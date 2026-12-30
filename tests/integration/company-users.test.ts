import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createLocalServer } from '../../scripts/local-server.ts';
import type { Identity } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asUser, inCompany, inWorkspace, type Repository } from '../../src/database/repository.ts';
import { listCompanyUsers } from '../../src/rules/company-users.ts';
import { inviteToCompany } from '../../src/rules/invitations.ts';
import {
  changeCompanyMemberRole,
  changeCompanyMemberStatus,
  type NewRole,
  setMemberWorkspaces,
} from '../../src/rules/members.ts';
import {
  approveSession,
  connectToDatabase,
  createCompany,
  createPerson,
  createWorkspace,
  waitForLock,
} from './support/database';
import { createFixtureUser, signInAs } from './support/users';

// Card #89: o administrador da companhia cuida de quem já está na lista dela.
//
// | Companhia | Administradores da companhia | Membros                 | Ambientes             |
// | família   | Ana, Davi                    | Caio (só a casa)        | casa, viagens, chalé  |
// | outra     | Bruno                        | Ana e Caio (só o sítio) | sítio                 |
// A Mia é Super Admin Master, sem vínculo com nenhuma. O chalé está inativo.
describe('gestão de usuários da companhia', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let ana: Identity;
  let bruno: Identity;
  let caio: Identity;
  let davi: Identity;
  let mia: Identity;
  let family: string;
  let other: string;
  let house: string;
  let trips: string;
  let chalet: string;
  let retreat: string;

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 3 });
    [ana, bruno, mia] = await Promise.all(Array.from({ length: 3 }, () => createPerson(admin)));
    await admin`insert into private.user_privileges (auth_user_id, is_master) values (${mia.userId}, true)`;
  });

  beforeEach(async () => {
    // Novos a cada teste: `usable` traz os ambientes de todas as companhias da pessoa.
    [caio, davi] = await Promise.all([createPerson(admin), createPerson(admin)]);
    family = await createCompany(admin, [[ana, 'company_admin'], [davi, 'company_admin'], [caio, 'member']]);
    other = await createCompany(admin, [[bruno, 'company_admin'], [ana, 'member'], [caio, 'member']]);
    house = await createWorkspace(admin, family, ana, [caio]);
    trips = await createWorkspace(admin, family, ana, [], 'Viagens Fictícias');
    chalet = await createWorkspace(admin, family, ana, [], 'Chalé Fictício');
    retreat = await createWorkspace(admin, other, bruno, [ana, caio], 'Sítio Fictício');
    await admin`update public.workspaces set status = 'inactive', deactivated_by = ${ana.userId} where id = ${chalet}`;
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  const within = <T>(actor: Identity, company: string, operation: (r: Repository) => Promise<T>) =>
    inCompany(actor, company, operation, database);
  const changeStatus = (actor: Identity, target: Identity, status: 'active' | 'inactive', company = family) =>
    within(actor, company, (r) => changeCompanyMemberStatus(r, target.userId, status));
  const changeRole = (actor: Identity, target: Identity, newRole: NewRole, company = family) =>
    within(actor, company, (r) => changeCompanyMemberRole(r, target.userId, newRole));
  const setWorkspaces = (actor: Identity, target: Identity, workspaceIds: string[], company = family) =>
    within(actor, company, (r) => setMemberWorkspaces(r, target.userId, workspaceIds));
  const list = (actor: Identity, company = family) => within(actor, company, listCompanyUsers);

  const usable = async (person: Identity) =>
    (await asUser(person, (r) => r.myWorkspaces(), { connection: database })).map(({ id }) => id).sort();
  const membership = async ({ userId }: Identity, company = family) => {
    const [row] = await admin`select role, status from public.company_members
                              where company_id = ${company} and user_id = ${userId}`;
    return { ...row };
  };
  const snapshot = async () => [
    ...(await admin`select * from public.company_members where company_id in ${admin([family, other])}
                    order by company_id, user_id`),
    ...(await admin`select * from public.workspace_members where workspace_id in ${admin([house, trips, chalet, retreat])}
                    order by workspace_id, user_id`),
  ];
  const history = async (entityId: string) =>
    (await admin`select actor_id, action, fields, before, after from private.audit_logs
                 where entity_id = ${entityId} order by created_at`).map((row) => ({ ...row }));

  /** As três ações, com um pedido que valeria se quem pede pudesse fazê-lo. */
  const actions = [
    ['desativar', (actor: Identity, target: Identity, company?: string) => changeStatus(actor, target, 'inactive', company)],
    ['trocar o tipo', (actor: Identity, target: Identity, company?: string) => changeRole(actor, target, { role: 'company_admin' }, company)],
    ['definir os ambientes', (actor: Identity, target: Identity, company?: string) => setWorkspaces(actor, target, [], company)],
  ] as const;

  describe.each(actions)('recusas ao %s', (_name, act) => {
    it('membro, administrador de outra companhia e Super Admin Master de fora não mudam nada', async () => {
      const before = await snapshot();

      await expect(act(caio, davi)).rejects.toMatchObject({ status: 403, code: 'forbidden' });
      await expect(act(bruno, caio)).rejects.toMatchObject({ status: 404, code: 'company_not_found' });
      await expect(act(mia, caio)).rejects.toMatchObject({ status: 404, code: 'company_not_found' });
      // Administradora em uma e membro na outra: o papel não atravessa.
      await expect(act(ana, caio, other)).rejects.toMatchObject({ status: 403, code: 'forbidden' });
      const withoutDevice = { ...ana, sessionId: randomUUID() };
      await expect(act(withoutDevice, caio)).rejects.toMatchObject({ status: 403, code: 'session_not_approved' });

      expect(await snapshot()).toEqual(before);
    });

    it('pessoa de outra companhia responde igual a uma que não existe', async () => {
      const before = await snapshot();

      for (const target of [bruno, { ...bruno, userId: randomUUID() }]) {
        await expect(act(ana, target)).rejects.toMatchObject({ status: 404, code: 'person_not_found' });
      }

      expect(await snapshot()).toEqual(before);
    });

    it('ninguém muda a si mesmo, nem com o id em maiúsculas', async () => {
      const before = await snapshot();

      for (const target of [ana, { ...ana, userId: ana.userId.toUpperCase() }]) {
        await expect(act(ana, target)).rejects.toMatchObject({ status: 409, code: 'own_membership' });
      }

      expect(await snapshot()).toEqual(before);
    });
  });

  describe('habilitar e desativar', () => {
    it('perde o acesso na próxima chamada, continua na lista e volta sem convite, com os mesmos ambientes', async () => {
      await changeStatus(ana, caio, 'inactive');

      expect(await usable(caio)).toEqual([retreat]);
      await expect(inWorkspace(caio, house, async () => {}, database)).rejects.toMatchObject({
        code: 'workspace_not_found',
      });
      expect((await list(ana)).people).toContainEqual(
        expect.objectContaining({ userId: caio.userId, status: 'inactive', accountStatus: 'active' }),
      );
      const invitation = { email: caio.confirmedEmail!, role: 'member' as const, workspaceIds: [house] };
      await expect(within(ana, family, (r) => inviteToCompany(r, invitation, async () => {}))).rejects.toMatchObject({
        code: 'person_already_listed',
      });

      await changeStatus(davi, caio, 'active');
      expect(await usable(caio)).toEqual([house, retreat].sort());
      expect(await membership(caio, other)).toEqual({ role: 'member', status: 'active' });
    });

    it('vale também para outro administrador da companhia', async () => {
      await changeStatus(ana, davi, 'inactive');
      await expect(list(davi)).rejects.toMatchObject({ code: 'company_not_found' });

      await changeStatus(ana, davi, 'active');
      expect(await usable(davi)).toEqual([house, trips].sort());
    });

    it('quem o Super Admin Master desativou no sistema não volta pelo administrador da companhia', async () => {
      await changeStatus(ana, caio, 'inactive');
      await admin`update public.profiles set status = 'inactive' where auth_user_id = ${caio.userId}`;
      const before = await snapshot();

      await expect(changeStatus(ana, caio, 'active')).rejects.toMatchObject({
        status: 403,
        code: 'person_deactivated_by_master',
      });
      expect(await snapshot()).toEqual(before);
      expect((await list(ana)).people).toContainEqual(
        expect.objectContaining({ userId: caio.userId, accountStatus: 'inactive' }),
      );
      const [profile] = await admin`select status from public.profiles where auth_user_id = ${caio.userId}`;
      expect(profile.status).toBe('inactive');

      // Depois que ele reativa a conta, o vínculo volta a ser do administrador da companhia.
      await admin`update public.profiles set status = 'active' where auth_user_id = ${caio.userId}`;
      await changeStatus(ana, caio, 'active');
      expect(await usable(caio)).toEqual([house, retreat].sort());
    });

    it('tirar o acesso de quem está desativado no sistema continua possível', async () => {
      await admin`update public.profiles set status = 'inactive' where auth_user_id = ${caio.userId}`;

      await changeStatus(ana, caio, 'inactive');
      expect(await membership(caio)).toEqual({ role: 'member', status: 'inactive' });
    });
  });

  describe('trocar o tipo', () => {
    it('vale na próxima chamada, nos dois sentidos, e só nesta companhia', async () => {
      await changeRole(ana, caio, { role: 'company_admin' });
      expect(await usable(caio)).toEqual([house, trips, retreat].sort());
      expect((await list(caio)).people).toHaveLength(3);
      await expect(list(caio, other)).rejects.toMatchObject({ code: 'forbidden' });

      // A casa era dele antes de virar administrador, mas não foi marcada agora.
      await changeRole(ana, caio, { role: 'member', workspaceIds: [trips] });
      expect(await usable(caio)).toEqual([trips, retreat].sort());
      await expect(list(caio)).rejects.toMatchObject({ code: 'forbidden' });
      expect(await membership(caio, other)).toEqual({ role: 'member', status: 'active' });
    });

    it('administrador da companhia pode virar membro sem nenhum ambiente', async () => {
      await changeRole(ana, davi, { role: 'member', workspaceIds: [] });

      expect(await usable(davi)).toEqual([]);
    });

    it('com um ambiente de outra companhia, nem o tipo nem os ambientes mudam', async () => {
      const before = await snapshot();

      for (const id of [retreat, randomUUID()]) {
        await expect(changeRole(ana, davi, { role: 'member', workspaceIds: [house, id] })).rejects.toMatchObject({
          status: 404,
          code: 'workspace_not_found',
        });
      }

      expect(await snapshot()).toEqual(before);
    });

    it('trocar o tipo de quem está desativado não devolve o acesso', async () => {
      await changeStatus(ana, caio, 'inactive');
      await changeRole(ana, caio, { role: 'company_admin' });

      expect(await membership(caio)).toEqual({ role: 'company_admin', status: 'inactive' });
      expect(await usable(caio)).toEqual([retreat]);
    });
  });

  describe('definir os ambientes do membro', () => {
    it('habilita os marcados e desabilita os outros, reaproveitando o vínculo', async () => {
      await setWorkspaces(ana, caio, [trips, trips]);
      expect(await usable(caio)).toEqual([trips, retreat].sort());
      await setWorkspaces(ana, caio, [house, trips]);
      expect(await usable(caio)).toEqual([house, trips, retreat].sort());
      await setWorkspaces(ana, caio, []);
      expect(await usable(caio)).toEqual([retreat]);

      const rows = await admin`select workspace_id, status, deleted_at from public.workspace_members
                               where user_id = ${caio.userId} and workspace_id in ${admin([house, trips, chalet])}`;
      expect(rows).toHaveLength(2);
      expect(rows.every(({ status, deleted_at }) => status === 'inactive' && deleted_at === null)).toBe(true);
    });

    it('ambiente inativo pode ser marcado, e só dá acesso quando voltar', async () => {
      await setWorkspaces(ana, caio, [house, chalet]);
      expect(await usable(caio)).toEqual([house, retreat].sort());

      const { people, workspaces } = await list(ana);
      expect(people.find(({ userId }) => userId === caio.userId)?.workspaces).toEqual([
        { id: house, name: 'Casa Fictícia', status: 'active' },
        { id: chalet, name: 'Chalé Fictício', status: 'inactive' },
      ]);
      // Só os desta companhia, inclusive o inativo.
      expect(workspaces).toEqual([
        { id: house, name: 'Casa Fictícia', status: 'active' },
        { id: chalet, name: 'Chalé Fictício', status: 'inactive' },
        { id: trips, name: 'Viagens Fictícias', status: 'active' },
      ]);

      await admin`update public.workspaces set status = 'active', deactivated_by = null where id = ${chalet}`;
      expect(await usable(caio)).toEqual([house, chalet, retreat].sort());
    });

    it('ambiente de outra companhia desfaz o pedido inteiro', async () => {
      const before = await snapshot();

      await expect(setWorkspaces(ana, caio, [trips, retreat])).rejects.toMatchObject({
        status: 404,
        code: 'workspace_not_found',
      });

      expect(await snapshot()).toEqual(before);
    });

    it('administrador da companhia usa todos: não há o que marcar', async () => {
      await expect(setWorkspaces(ana, davi, [house])).rejects.toMatchObject({
        status: 409,
        code: 'person_uses_all_workspaces',
      });
    });
  });

  it('a auditoria guarda quem mudou, o antes e o depois, e repetir o pedido não gera registro', async () => {
    const inCompanyRow = { company_id: family, user_id: caio.userId };
    const inHouse = { workspace_id: house, user_id: caio.userId };
    for (let i = 0; i < 2; i++) await changeStatus(ana, caio, 'inactive');
    for (let i = 0; i < 2; i++) await setWorkspaces(davi, caio, []);
    for (let i = 0; i < 2; i++) await changeRole(ana, caio, { role: 'company_admin' });

    expect(await history(`${family}/${caio.userId}`)).toEqual([
      {
        actor_id: ana.userId,
        action: 'update',
        fields: ['status'],
        before: { ...inCompanyRow, role: 'member', status: 'active' },
        after: { ...inCompanyRow, role: 'member', status: 'inactive' },
      },
      {
        actor_id: ana.userId,
        action: 'update',
        fields: ['role'],
        before: { ...inCompanyRow, role: 'member', status: 'inactive' },
        after: { ...inCompanyRow, role: 'company_admin', status: 'inactive' },
      },
    ]);
    expect(await history(`${house}/${caio.userId}`)).toEqual([
      {
        actor_id: davi.userId,
        action: 'update',
        fields: ['status'],
        before: { ...inHouse, status: 'active' },
        after: { ...inHouse, status: 'inactive' },
      },
    ]);
  });

  describe('duas mudanças ao mesmo tempo', () => {
    /** Segura a primeira mudança aberta até a segunda ficar presa na trava, e então deixa as duas seguirem. */
    const overlap = async (
      actor: Identity,
      first: (r: Repository) => Promise<void>,
      second: () => Promise<void>,
    ) => {
      let secondResult!: Promise<PromiseSettledResult<void>[]>;
      await within(actor, family, async (r) => {
        await first(r);
        secondResult = Promise.allSettled([second()]);
        await waitForLock(admin, 'company_members');
      });
      return (await secondResult)[0];
    };

    it('administradores da companhia que se desativam: vale o primeiro, e um continua', async () => {
      // Nas duas ordens: a trava segue o id, não quem pediu.
      for (const [first, second] of [[ana, davi], [davi, ana]]) {
        const result = await overlap(
          first,
          (r) => changeCompanyMemberStatus(r, second.userId, 'inactive'),
          () => changeStatus(second, first, 'inactive'),
        );

        expect(result).toMatchObject({ status: 'rejected', reason: { status: 403, code: 'forbidden' } });
        expect(await membership(first)).toEqual({ role: 'company_admin', status: 'active' });
        expect(await membership(second)).toEqual({ role: 'company_admin', status: 'inactive' });
        await changeStatus(first, second, 'active');
      }
    });

    it('quem deixou de ser administrador da companhia no meio do caminho não muda mais ninguém', async () => {
      const result = await overlap(
        ana,
        (r) => changeCompanyMemberRole(r, davi.userId, { role: 'member', workspaceIds: [] }),
        () => changeStatus(davi, caio, 'inactive'),
      );

      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'forbidden' } });
      expect(await membership(caio)).toEqual({ role: 'member', status: 'active' });
    });

    it('na mesma pessoa, a segunda espera e vale por inteiro', async () => {
      const result = await overlap(
        ana,
        (r) => setMemberWorkspaces(r, caio.userId, [house, chalet]),
        () => setWorkspaces(davi, caio, [trips]),
      );

      expect(result.status).toBe('fulfilled');
      expect(await usable(caio)).toEqual([trips, retreat].sort());
      expect((await list(ana)).people.find(({ userId }) => userId === caio.userId)?.workspaces).toEqual([
        { id: trips, name: 'Viagens Fictícias', status: 'active' },
      ]);
    });

    it('definir ambientes de quem acabou de virar administrador da companhia é recusado', async () => {
      const result = await overlap(
        ana,
        (r) => changeCompanyMemberRole(r, caio.userId, { role: 'company_admin' }),
        () => setWorkspaces(davi, caio, []),
      );

      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'person_uses_all_workspaces' } });
      expect(await membership(caio)).toEqual({ role: 'company_admin', status: 'active' });
    });
  });

  describe('pelas rotas', () => {
    let server: Awaited<ReturnType<typeof createLocalServer>>;
    let url: string;
    let eva: Identity;
    let evasToken: string;
    let company: string;
    let office: string;

    beforeAll(async () => {
      server = await createLocalServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const user = await createFixtureUser();
      await admin`insert into public.profiles (auth_user_id, name, email) values (${user.id}, 'Eva Fictícia', ${user.email})`;
      const { data } = await (await signInAs(user)).auth.getSession();
      evasToken = data.session!.access_token;
      const { session_id } = JSON.parse(Buffer.from(evasToken.split('.')[1], 'base64url').toString());
      await approveSession(admin, user.id, session_id);
      eva = { userId: user.id } as Identity;
    });

    beforeEach(async () => {
      company = await createCompany(admin, [[eva, 'company_admin'], [caio, 'member']]);
      office = await createWorkspace(admin, company, eva, [], 'Escritório Fictício');
    });

    afterAll(async () => {
      await new Promise((resolve) => server.close(resolve));
    });

    const post = async (action: string, body: object, token: string | undefined = evasToken) => {
      const response = await fetch(`${url}/api/company-users/${action}`, {
        method: 'POST',
        headers: token ? { authorization: `Bearer ${token}` } : {},
        body: JSON.stringify(body),
      });
      const content = (await response.json()) as { error?: { code: string } };
      return { status: response.status, code: content.error?.code, body: content };
    };

    it('as três ações funcionam com login verdadeiro', async () => {
      const target = { companyId: company, userId: caio.userId };
      const done = { status: 200, body: {} };

      expect(await post('workspaces', { ...target, workspaceIds: [office.toUpperCase()] })).toMatchObject(done);
      expect(await usable(caio)).toContain(office);
      expect(await post('status', { ...target, status: 'inactive' })).toMatchObject(done);
      expect(await usable(caio)).not.toContain(office);
      expect(await post('role', { ...target, role: 'company_admin' })).toMatchObject(done);
      expect(await post('role', { ...target, role: 'member', workspaceIds: [] })).toMatchObject(done);
      expect(await membership(caio, company)).toEqual({ role: 'member', status: 'inactive' });
    });

    it('sem login, fora do formato ou em outra companhia, nada muda', async () => {
      const target = { companyId: company, userId: caio.userId };
      const requests = {
        status: { ...target, status: 'inactive' },
        role: { ...target, role: 'company_admin' },
        workspaces: { ...target, workspaceIds: [office] },
      };
      for (const [action, body] of Object.entries(requests)) {
        expect(await post(action, body, '')).toMatchObject({ status: 401, code: 'unauthenticated' });
        expect(await post(action, { ...body, extra: true })).toMatchObject({ status: 422, code: 'invalid_input' });
        expect(await post(action, { ...body, userId: 'x' })).toMatchObject({ status: 422, code: 'invalid_input' });
        expect(await post(action, { ...body, companyId: family })).toMatchObject({
          status: 404,
          code: 'company_not_found',
        });
      }
      const invalid: [string, object][] = [
        ['status', { ...target, status: 'deleted' }],
        ['role', { ...target, role: 'master' }],
        // Sem a lista, não dá para saber com quais ambientes a pessoa fica.
        ['role', { ...target, role: 'member' }],
        ['role', { ...target, role: 'company_admin', workspaceIds: [office] }],
        ['workspaces', target],
      ];
      for (const [action, body] of invalid) {
        expect(await post(action, body)).toMatchObject({ status: 422, code: 'invalid_input' });
      }

      expect(await membership(caio, company)).toEqual({ role: 'member', status: 'active' });
      expect(await usable(caio)).not.toContain(office);
    });
  });
});
