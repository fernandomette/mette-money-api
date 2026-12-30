import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identity } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asUser } from '../../src/database/repository.ts';
import { acceptInvitation } from '../../src/rules/invitations.ts';
import { generateToken, hashToken } from '../../src/tokens.ts';
import { connectToDatabase, createWorkspace, createCompany, createPerson, waitForLock } from './support/database';

// T05: convite reutilizado, vencido ou de outra pessoa é negado, sem criar vínculo.
describe('aceitar convite', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let ana: Identity;

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 2 });
    ana = await createPerson(admin);
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  type Role = 'member' | 'company_admin';

  /** Uma pessoa convidada pela Ana para uma companhia nova. O membro, para o ambiente dela. */
  async function invite(role: Role = 'member', invitedBy = ana) {
    const person = await createPerson(admin);
    const companyId = await createCompany(admin, [[ana, 'company_admin']]);
    const workspaceId = await createWorkspace(admin, companyId, ana);
    const token = await send(person, companyId, role, [workspaceId], invitedBy);
    const [{ id }] = await admin`
      select id from private.company_invitations where company_id = ${companyId}`;
    return { person, companyId, workspaceId, token, invitationId: id as string };
  }

  async function send(
    person: Identity,
    companyId: string,
    role: Role,
    workspaceIds: string[],
    invitedBy = ana,
  ) {
    const token = generateToken();
    await admin`
      insert into private.company_invitations (company_id, email, role, workspace_ids, token_hash, created_by)
      values (${companyId}, ${person.confirmedEmail}, ${role}, ${role === 'member' ? workspaceIds : []}::uuid[],
              ${hashToken(token)}, ${invitedBy.userId})`;
    return token;
  }

  const accept = (person: Identity, token: string) =>
    asUser(person, (repository) => acceptInvitation(repository, { token, name: 'Pessoa Fictícia' }), {
      writeWithoutDevice: true,
      connection: database,
    });

  /** Vínculos com a companhia, menos o da Ana, ambientes liberados e situação do convite. */
  const state = async (workspaceId: string) => {
    const memberships = await admin`
      select m.user_id, m.role, m.status from public.company_members m
      join public.workspaces w on w.company_id = m.company_id
      where w.id = ${workspaceId} and m.user_id <> ${ana.userId}`;
    const allowed = await admin`
      select user_id from public.workspace_members where workspace_id = ${workspaceId}`;
    const [invitation] = await admin`
      select i.status from private.company_invitations i
      join public.workspaces w on w.company_id = i.company_id where w.id = ${workspaceId}`;
    return {
      memberships: [...memberships],
      allowed: allowed.map(({ user_id }) => user_id),
      invitation: invitation.status,
    };
  };

  it('convite válido funciona uma vez, com o papel do convite, mesmo sem aparelho aprovado', async () => {
    const { person, companyId, workspaceId, token, invitationId } = await invite('company_admin');
    const withoutDevice = { ...person, sessionId: crypto.randomUUID() };

    expect(await accept(withoutDevice, token)).toBe(companyId);
    await expect(accept(person, token)).rejects.toMatchObject({ code: 'invalid_invitation' });

    expect(await state(workspaceId)).toEqual({
      memberships: [{ user_id: person.userId, role: 'company_admin', status: 'active' }],
      // Administrador alcança todos os ambientes sem precisar de linha em cada um.
      allowed: [],
      invitation: 'accepted',
    });
    const records = await admin`
      select entity, action, actor_id, request_id from private.audit_logs
      where entity_id in (${invitationId}, ${`${companyId}/${person.userId}`}) order by entity`;
    const actor = { actor_id: person.userId, request_id: person.requestId };
    expect([...records]).toEqual([
      { entity: 'company_invitations', action: 'update', ...actor },
      { entity: 'company_members', action: 'create', ...actor },
    ]);
  });

  type Invitation = Awaited<ReturnType<typeof invite>>;
  const REJECTED: [string, (invitation: Invitation) => Promise<Partial<Invitation> | void>][] = [
    ['de outra pessoa', async () => ({ person: await createPerson(admin) })],
    ['com token inexistente', async () => ({ token: generateToken() })],
    ['com token vazio', async () => ({ token: '' })],
    ['por quem não confirmou o e-mail', async ({ person }) => ({ person: { ...person, confirmedEmail: null } })],
    ['vencido', async ({ invitationId }) => void (await admin`
      update private.company_invitations
      set created_at = now() - interval '169 hours', expires_at = now() - interval '1 hour' where id = ${invitationId}`)],
    ['revogado', async ({ invitationId }) => void (await admin`
      update private.company_invitations set status = 'revoked' where id = ${invitationId}`)],
    ['apagado', async ({ invitationId }) => void (await admin`
      update private.company_invitations set deleted_at = now() where id = ${invitationId}`)],
    ['para ambiente inativo', async ({ workspaceId }) => void (await admin`
      update public.workspaces set status = 'inactive' where id = ${workspaceId}`)],
    ['para ambiente apagado', async ({ workspaceId }) => void (await admin`
      update public.workspaces set deleted_at = now() where id = ${workspaceId}`)],
    ['para companhia inativa', async ({ companyId }) => void (await admin`
      update public.companies set status = 'inactive' where id = ${companyId}`)],
    ['para companhia apagada', async ({ companyId }) => void (await admin`
      update public.companies set deleted_at = now() where id = ${companyId}`)],
    ['por quem teve o perfil apagado', async ({ person }) => void (await admin`
      update public.profiles set deleted_at = now() where auth_user_id = ${person.userId}`)],
  ];
  it.each(REJECTED)('é negado %s, sem dizer o motivo', async (_, change) => {
    const invitation = await invite();
    const before = await state(invitation.workspaceId);
    const { person, token } = { ...invitation, ...(await change(invitation)) };
    const expected = { ...before, invitation: (await state(invitation.workspaceId)).invitation };

    await expect(accept(person, token)).rejects.toMatchObject({
      status: 404,
      code: 'invalid_invitation',
    });

    expect(await state(invitation.workspaceId)).toEqual(expected);
  });

  it('conta inativa é recusada', async () => {
    const { person, workspaceId, token } = await invite();
    await admin`update public.profiles set status = 'inactive' where auth_user_id = ${person.userId}`;

    await expect(accept(person, token)).rejects.toMatchObject({ code: 'inactive_account' });
    expect((await state(workspaceId)).memberships).toEqual([]);
  });

  it('quem já tem vínculo não muda de papel nem volta, e o convite continua pendente', async () => {
    const CASES = [
      { invitedAs: 'company_admin', role: 'member', status: 'active', deleted: null },
      { invitedAs: 'member', role: 'member', status: 'active', deleted: null },
      { invitedAs: 'member', role: 'company_admin', status: 'active', deleted: null },
      { invitedAs: 'member', role: 'member', status: 'inactive', deleted: null },
      { invitedAs: 'member', role: 'member', status: 'active', deleted: new Date() },
    ] as const;
    for (const { invitedAs, role, status, deleted } of CASES) {
      const { person, companyId, workspaceId, token } = await invite(invitedAs);
      await admin`insert into public.company_members (company_id, user_id, role, status, deleted_at)
                  values (${companyId}, ${person.userId}, ${role}, ${status}, ${deleted})`;

      await expect(accept(person, token)).rejects.toMatchObject({ code: 'membership_already_exists' });

      expect(await state(workspaceId)).toEqual({
        memberships: [{ user_id: person.userId, role, status }],
        allowed: [],
        invitation: 'pending',
      });
    }
  });

  it('membro alcança só os ambientes do convite, inclusive o que foi desativado e voltou', async () => {
    const person = await createPerson(admin);
    const companyId = await createCompany(admin, [[ana, 'company_admin']]);
    const [house, trips, notInvited] = await Promise.all(
      ['Casa', 'Viagens', 'Reserva'].map((name) => createWorkspace(admin, companyId, ana, [], name)),
    );
    const otherCompany = await createCompany(admin, [[ana, 'company_admin']]);
    const foreign = await createWorkspace(admin, otherCompany, ana);
    const usable = async () => {
      const list = await asUser(person, (r) => r.myWorkspaces(), { connection: database });
      return list.map(({ id }) => id).sort();
    };
    // Um id de outra companhia na lista não libera nada, nem se entrar direto no banco.
    const token = await send(person, companyId, 'member', [house, trips, foreign]);
    await admin`update public.workspaces set status = 'inactive' where id = ${trips}`;

    await accept(person, token);

    expect(await usable()).toEqual([house]);
    await admin`update public.workspaces set status = 'active' where id = ${trips}`;
    expect(await usable()).toEqual([house, trips].sort());
    expect(await usable()).not.toContain(notInvited);
  });

  // T35: vale para os dois papéis, porque membro também vê dados financeiros.
  describe.each(['pessoa comum', 'Super Admin Master'])('convite aceito por %s', (type) => {
    const prepare = async (role: Role) => {
      const invitation = await invite(role);
      if (type === 'Super Admin Master') {
        await admin`insert into private.user_privileges (auth_user_id, is_master)
                    values (${invitation.person.userId}, true)`;
      }
      return invitation;
    };

    it.each(['member', 'company_admin'] as const)('de uma administradora, entra como %s', async (role) => {
      const { person, companyId, token } = await prepare(role);

      expect(await accept(person, token)).toBe(companyId);
    });

    it.each([
      ['de quem foi retirado', { role: 'company_admin', status: 'active', deleted: true }],
      ['de quem foi pausado', { role: 'company_admin', status: 'inactive', deleted: false }],
      ['de quem virou membro', { role: 'member', status: 'active', deleted: false }],
      ['da própria pessoa', 'self'],
      ['sem autor', null],
    ] as const)('%s não serve', async (_, author) => {
      for (const role of ['member', 'company_admin'] as const) {
        const { person, companyId, workspaceId, invitationId, token } = await prepare(role);
        const actor = author === 'self' ? person : author && (await createPerson(admin));
        if (author && author !== 'self') {
          await admin`insert into public.company_members (company_id, user_id, role, status, deleted_at)
                      values (${companyId}, ${actor!.userId}, ${author.role}, ${author.status},
                              ${author.deleted ? new Date() : null})`;
        }
        await admin`update private.company_invitations set created_by = ${actor?.userId ?? null}
                    where id = ${invitationId}`;

        await expect(accept(person, token)).rejects.toMatchObject({ code: 'invalid_invitation' });

        const { memberships, allowed, invitation } = await state(workspaceId);
        expect(memberships.some(({ user_id }) => user_id === person.userId)).toBe(false);
        expect({ allowed, invitation }).toEqual({ allowed: [], invitation: 'pending' });
      }
    });
  });

  // O caso mais difícil: o segundo aceite começa antes de o primeiro terminar.
  it('dois aceites ao mesmo tempo criam um vínculo só', async () => {
    const { person, workspaceId, token } = await invite();
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    let markAccepted = () => {};
    const firstAccepted = new Promise<void>((resolve) => (markAccepted = resolve));

    const first = asUser(
      person,
      async (repository) => {
        await acceptInvitation(repository, { token });
        markAccepted();
        await waiting;
      },
      { writeWithoutDevice: true, connection: database },
    );
    await firstAccepted;
    // Sem `await`: esta chamada fica presa até a primeira transação terminar.
    const second = accept(person, token).then(
      () => 'accepted',
      (error: { code: string }) => error.code,
    );
    await waitForLock(admin, 'company_invitations');
    release();
    await first;

    expect(await second).toBe('invalid_invitation');
    expect(await state(workspaceId)).toEqual({
      memberships: [{ user_id: person.userId, role: 'member', status: 'active' }],
      allowed: [person.userId],
      invitation: 'accepted',
    });
  });

  it('aceite espera a retirada de quem convidou e então é recusado', async () => {
    const inviter = await createPerson(admin);
    const { person, companyId, workspaceId, token } = await invite('company_admin', inviter);
    await admin`insert into public.company_members (company_id, user_id, role)
                values (${companyId}, ${inviter.userId}, 'company_admin')`;

    let acceptance: Promise<string> | undefined;
    await admin.begin(async (tx) => {
      await tx`update public.company_members set deleted_at = now()
               where company_id = ${companyId} and user_id = ${inviter.userId}`;
      acceptance = accept(person, token).then(
        () => 'accepted',
        (error: { code: string }) => error.code,
      );
      await waitForLock(admin, 'company_members');
    });

    expect(await acceptance).toBe('invalid_invitation');
    expect((await state(workspaceId)).invitation).toBe('pending');
  });
});
