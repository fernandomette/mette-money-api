import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identity } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asUser, inCompany, inWorkspace, type Repository } from '../../src/database/repository.ts';
import { createWorkspace as newWorkspace, changeWorkspaceStatus } from '../../src/rules/workspaces.ts';
import { changePersonStatus, removePerson } from '../../src/rules/members.ts';
import { connectToDatabase, createWorkspace, createCompany, createPerson } from './support/database';

// Card #79 (D36; T33, T34 e T35): o papel é da companhia, e uma companhia não enxerga outra.
//
// | Companhia | Administradores | Membros                          | Ambientes (quem criou)        |
// | familia   | Ana, Davi       | Caio (só a casa), Fábio (nenhum) | casa (Ana), viagens (Davi)    |
// | outra     | Bruno           | Ana (só o sítio)                 | sitio e reserva (Bruno)       |
// | da Mia    | Mia             |                                  | conta (Mia)                   |
// A Mia é Super Admin Master.
describe('companhias e papéis', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let ana: Identity;
  let bruno: Identity;
  let caio: Identity;
  let davi: Identity;
  let fabio: Identity;
  let mia: Identity;
  let family: string;
  let other: string;
  let miasCompany: string;
  const ids: Record<string, string> = {};

  // Cada teste começa com companhias novas: o que um muda não afeta o outro.
  const setUp = async () => {
    family = await createCompany(admin, [
      [ana, 'company_admin'],
      [davi, 'company_admin'],
      [caio, 'member'],
      [fabio, 'member'],
    ]);
    other = await createCompany(admin, [[bruno, 'company_admin'], [ana, 'member']]);
    miasCompany = await createCompany(admin, [[mia, 'company_admin']]);
    ids.house = await createWorkspace(admin, family, ana, [caio]);
    ids.trips = await createWorkspace(admin, family, davi);
    ids.retreat = await createWorkspace(admin, other, bruno, [ana]);
    ids.reserve = await createWorkspace(admin, other, bruno);
    ids.account = await createWorkspace(admin, miasCompany, mia);
  };

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 2 });
    [ana, bruno, caio, davi, fabio, mia] = await Promise.all(
      Array.from({ length: 6 }, () => createPerson(admin)),
    );
    await admin`insert into private.user_privileges (auth_user_id, is_master) values (${mia.userId}, true)`;
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  const personally = <T>(actor: Identity, operation: (r: Repository) => Promise<T>) =>
    asUser(actor, operation, { connection: database });
  const within = <T>(actor: Identity, company: string, operation: (r: Repository) => Promise<T>) =>
    inCompany(actor, company, operation, database);
  const nameOf = (id: string) => Object.keys(ids).find((name) => ids[name] === id);

  /** Ambientes que a pessoa consegue abrir, tentando todos. A lista dela precisa ser igual. */
  const usable = async (actor: Identity) => {
    const opened: string[] = [];
    for (const [name, id] of Object.entries(ids)) {
      try {
        const rows = await inWorkspace(actor, id, (r) => r.read('workspaces', ['id']), database);
        expect(rows).toEqual([{ id }]);
        opened.push(name);
      } catch (error) {
        expect(error).toMatchObject({ code: 'workspace_not_found' });
      }
    }
    const list = await personally(actor, (r) => r.myWorkspaces());
    expect(list.flatMap(({ id }) => nameOf(id) ?? []).sort()).toEqual(opened.sort());
    return opened;
  };
  const snapshot = async () => [
    ...(await admin`select * from public.workspaces where id in ${admin(Object.values(ids))} order by id`),
    ...(await admin`select * from public.company_members where company_id in ${admin([family, other, miasCompany])}
                    order by company_id, user_id`),
  ];

  it('administrador usa todos os ambientes da companhia; membro, só os liberados', async () => {
    await setUp();

    expect(await usable(davi)).toEqual(['house', 'trips']);
    // Administradora em uma e membro na outra: tudo da primeira, só o liberado da segunda.
    expect(await usable(ana)).toEqual(['house', 'retreat', 'trips']);
    expect(await usable(bruno)).toEqual(['reserve', 'retreat']);
    expect(await usable(caio)).toEqual(['house']);
    expect(await usable(fabio)).toEqual([]);
    // T35: ser Super Admin Master não libera nada.
    expect(await usable(mia)).toEqual(['account']);
  });

  it('cada pessoa lista só as próprias companhias, com o papel em cada uma', async () => {
    await setUp();
    const roles = async (actor: Identity) => {
      const list = await personally(actor, (r) => r.myCompanies());
      return [family, other, miasCompany].map((id) => list.find((c) => c.id === id)?.role);
    };

    expect(await roles(ana)).toEqual(['company_admin', 'member', undefined]);
    expect(await roles(bruno)).toEqual([undefined, 'company_admin', undefined]);
    expect(await roles(fabio)).toEqual(['member', undefined, undefined]);
    expect(await roles(mia)).toEqual([undefined, undefined, 'company_admin']);
    const withoutDevice = { ...ana, sessionId: randomUUID() };
    expect(await personally(withoutDevice, (r) => r.myCompanies())).toEqual([]);
    await expect(within(withoutDevice, family, async () => {})).rejects.toMatchObject({ code: 'session_not_approved' });
  });

  it('T33: só o administrador abre a companhia, e nada sai dela', async () => {
    await setUp();
    const before = await snapshot();
    let opened = false;
    const open = (actor: Identity, id: string) => within(actor, id, async () => (opened = true));

    for (const actor of [bruno, mia]) {
      await expect(open(actor, family)).rejects.toMatchObject({ status: 404, code: 'company_not_found' });
    }
    await expect(open(ana, randomUUID())).rejects.toMatchObject({ code: 'company_not_found' });
    for (const [actor, id] of [[caio, family], [ana, other]] as const) {
      await expect(open(actor, id)).rejects.toMatchObject({ status: 403, code: 'forbidden' });
    }
    expect(opened).toBe(false);

    const result = await within(ana, family, async (r) => ({
      companies: await r.read('companies', ['id']),
      workspaces: (await r.read('workspaces', ['id'])).map(({ id }) => nameOf(id)).sort(),
      people: (await r.read('companyMembers', ['userId'])).length,
      fromOutside: [
        ...(await r.read('companies', ['id'], { id: other })),
        ...(await r.read('workspaces', ['id'], { companyId: other })),
        ...(await r.read('companyMembers', ['userId'], { companyId: other })),
      ],
      updated:
        (await r.update('workspaces', { status: 'inactive' }, { id: ids.retreat })) +
        (await r.update('companyMembers', { status: 'inactive' }, { userId: bruno.userId })) +
        (await r.delete('companyMembers', { companyId: other })),
    }));
    expect(result).toEqual({
      companies: [{ id: family }],
      workspaces: ['house', 'trips'],
      people: 4,
      fromOutside: [],
      updated: 0,
    });
    // Dado do ambiente não sai pela companhia, nem para o administrador.
    await expect(within(ana, family, (r) => r.read('workspaceMembers', ['userId']))).rejects.toThrow(
      'não pode ser alcançada',
    );
    expect(await snapshot()).toEqual(before);
  });

  it('administrador cria ambiente na própria companhia', async () => {
    await setUp();
    const id = await within(davi, family, (r) => newWorkspace(r, { name: 'Novo Fictício' }));

    const [row] = await admin`select company_id, created_by, status, base_currency
                                from public.workspaces where id = ${id}`;
    expect(row).toEqual({
      company_id: family,
      created_by: davi.userId,
      status: 'active',
      base_currency: 'BRL',
    });
    const forOther = { name: 'X', companyId: other } as never;
    await expect(within(davi, family, (r) => newWorkspace(r, forOther))).rejects.toThrow('vêm do contexto');
    const moving = { companyId: other } as never;
    await expect(within(davi, family, (r) => r.update('workspaces', moving, { id }))).rejects.toThrow('não muda');
  });

  describe('ativar e desativar ambiente', () => {
    const change = (actor: Identity, workspace: string, status: 'active' | 'inactive', company = family) =>
      within(actor, company, (r) => changeWorkspaceStatus(r, ids[workspace], status));
    const currentState = async () =>
      (await admin`select status, deactivated_by from public.workspaces where id = ${ids.house}`)[0];

    it('só quem criou, e o membro perde o acesso na chamada seguinte', async () => {
      await setUp();

      await expect(change(davi, 'house', 'inactive')).rejects.toMatchObject({ code: 'not_workspace_creator' });
      await change(ana, 'house', 'inactive');
      expect(await currentState()).toEqual({ status: 'inactive', deactivated_by: ana.userId });
      expect(await usable(caio)).toEqual([]);
      expect(await usable(davi)).toEqual(['trips']);
      // O administrador ainda vê a linha, para poder reativar.
      expect(await within(ana, family, (r) => r.read('workspaces', ['status'], { id: ids.house }))).toEqual([
        { status: 'inactive' },
      ]);

      await expect(change(davi, 'house', 'active')).rejects.toMatchObject({ code: 'not_workspace_creator' });
      await change(ana, 'house', 'active');
      expect(await currentState()).toEqual({ status: 'active', deactivated_by: null });
      expect(await usable(caio)).toEqual(['house']);

      await expect(change(ana, 'retreat', 'inactive')).rejects.toMatchObject({ code: 'workspace_not_found' });
    });

    // O painel do Super Admin Master ainda não existe: aqui, a mudança dele é feita direto no banco.
    it('o que o Super Admin Master desativou, ou não se sabe quem, o administrador não reativa', async () => {
      await setUp();
      for (const author of [mia.userId, null]) {
        await admin`update public.workspaces set status = 'inactive', deactivated_by = ${author} where id = ${ids.house}`;

        // Desativar de novo também não troca a origem.
        for (const status of ['active', 'inactive'] as const) {
          await expect(change(ana, 'house', status)).rejects.toMatchObject({
            code: 'workspace_deactivated_by_master',
          });
        }
        expect(await currentState()).toEqual({ status: 'inactive', deactivated_by: author });
      }
    });

    it('ambiente sem autor registrado não é do administrador', async () => {
      await setUp();
      ids.old = await createWorkspace(admin, family, null);
      try {
        await expect(change(ana, 'old', 'inactive')).rejects.toMatchObject({ code: 'not_workspace_creator' });
      } finally {
        delete ids.old;
      }
    });
  });

  describe('pausar e retirar pessoas da companhia', () => {
    const pause = (actor: Identity, target: Identity, status: 'active' | 'inactive' = 'inactive') =>
      within(actor, family, (r) => changePersonStatus(r, 'companyMembers', target.userId, status));
    const remove = (actor: Identity, target: Identity) =>
      within(actor, family, (r) => removePerson(r, 'companyMembers', target.userId));

    it('ninguém pausa ou retira a si mesmo nem alguém de outra companhia', async () => {
      await setUp();
      const before = await snapshot();

      for (const action of [pause, remove]) {
        await expect(action(ana, ana)).rejects.toMatchObject({ code: 'own_membership' });
        const inUpperCase = { ...ana, userId: ana.userId.toUpperCase() };
        await expect(action(ana, inUpperCase)).rejects.toMatchObject({ code: 'own_membership' });
        await expect(action(ana, bruno)).rejects.toMatchObject({ code: 'person_not_found' });
        await expect(action(caio, fabio)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(action(mia, ana)).rejects.toMatchObject({ code: 'company_not_found' });
      }

      expect(await snapshot()).toEqual(before);
    });

    it('administrador pausa, reativa e retira membro e outro administrador', async () => {
      await setUp();

      await pause(davi, caio);
      expect(await usable(caio)).toEqual([]);
      await pause(davi, caio, 'active');
      expect(await usable(caio)).toEqual(['house']);
      await remove(davi, caio);
      expect(await usable(caio)).toEqual([]);

      await remove(davi, ana);
      // Na outra companhia, ela continua.
      expect(await usable(ana)).toEqual(['retreat']);
      await expect(within(ana, family, async () => {})).rejects.toMatchObject({ code: 'company_not_found' });
      // Quem saiu não volta por aqui.
      await expect(pause(davi, ana, 'active')).rejects.toMatchObject({ code: 'person_not_found' });
      const [row] = await admin`select deleted_by from public.company_members
                                  where company_id = ${family} and user_id = ${ana.userId}`;
      expect(row).toEqual({ deleted_by: davi.userId });
    });

    it('companhia sem administrador: os membros continuam nos ambientes liberados, e só neles', async () => {
      await setUp();
      await admin`update public.company_members set deleted_at = now()
                  where company_id = ${family} and role = 'company_admin'`;

      expect(await usable(caio)).toEqual(['house']);
      expect(await usable(davi)).toEqual([]);
    });

    it('administrador que vira membro só usa o que for liberado', async () => {
      await setUp();
      await admin`update public.company_members set role = 'member'
                  where company_id = ${family} and user_id = ${davi.userId}`;

      expect(await usable(davi)).toEqual([]);
    });

    it('ambiente liberado, sem vínculo com a companhia, não dá acesso', async () => {
      await setUp();
      await admin`insert into public.workspace_members (workspace_id, user_id)
                  values (${ids.house}, ${bruno.userId})`;

      expect(await usable(bruno)).toEqual(['reserve', 'retreat']);
    });
  });

  it('T33: companhia inativa bloqueia todos os ambientes dela, e só os dela', async () => {
    await setUp();
    await admin`update public.companies set status = 'inactive' where id = ${family}`;

    expect(await usable(ana)).toEqual(['retreat']);
    expect(await usable(caio)).toEqual([]);
    await expect(within(ana, family, async () => {})).rejects.toMatchObject({ code: 'company_not_found' });
  });
});
