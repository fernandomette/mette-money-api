import { sql as sqlFragment } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identity } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asUser, inWorkspace, type Repository } from '../../src/database/repository.ts';
import { auditLogs, companyMembers, securityEvents, workspaceMembers } from '../../src/database/tables.ts';
import { connectToDatabase, createWorkspace, createCompany, createPerson, waitForLock } from './support/database';

const PERMISSION_DENIED = { cause: { code: '42501' } };

// D35 e D38: datas, autores e auditoria são preenchidos pelo repositório, na transação da mudança.
describe('autoria e auditoria pelo repositório', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let ana: Identity;
  let bruno: Identity;
  let house: string;

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 1 });
    [ana, bruno] = await Promise.all([createPerson(admin), createPerson(admin)]);
    const family = await createCompany(admin, [[ana, 'company_admin'], [bruno, 'member']]);
    house = await createWorkspace(admin, family, ana, [bruno]);
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  const records = async (entityId: string) => [
    ...(await admin`
      select actor_id, db_role, entity, action, fields, before, after, request_id
      from private.audit_logs where entity_id = ${entityId} order by created_at`),
  ];

  it('alterar registra autor, data e request_id, sem guardar dado pessoal', async () => {
    await admin`update public.profiles set created_at = '2020-01-01', updated_at = '2020-01-01'
                where auth_user_id = ${ana.userId}`;

    const updated = await asUser(
      ana,
      (repository) => repository.update('profiles', { name: 'Ana Alterada' }, {}),
      { connection: database },
    );

    expect(updated).toBe(1);
    const [row] = await admin`
      select name, created_by, updated_by, created_at = '2020-01-01' as same_creation,
        updated_at > now() - interval '1 minute' as recent
      from public.profiles where auth_user_id = ${ana.userId}`;
    // Quem criou foi a preparação do teste, direto no banco.
    expect(row).toEqual({
      name: 'Ana Alterada',
      created_by: null,
      updated_by: ana.userId,
      same_creation: true,
      recent: true,
    });
    expect(await records(ana.userId)).toEqual([
      {
        actor_id: ana.userId,
        db_role: 'app_backend',
        entity: 'profiles',
        action: 'update',
        // O nome é dado pessoal: a auditoria diz que mudou, sem guardar o valor.
        fields: ['name'],
        before: { status: 'active' },
        after: { status: 'active' },
        request_id: ana.requestId,
      },
    ]);
  });

  it('criar, alterar e apagar ficam registrados, com antes e depois', async () => {
    const caio = await createPerson(admin);
    const filter = { userId: caio.userId };
    const write = <T>(operation: (repository: Repository) => Promise<T>) =>
      inWorkspace(ana, house, operation, database);

    await write((r) => r.create('workspaceMembers', filter));
    await write((r) => r.update('workspaceMembers', { status: 'inactive' }, filter));
    // Gravar o mesmo valor também é um registro, sem campos.
    await write((r) => r.update('workspaceMembers', { status: 'inactive' }, filter));
    await write((r) => r.delete('workspaceMembers', filter));

    const row = { workspace_id: house, user_id: caio.userId, role: 'member' };
    const active = { ...row, status: 'active' };
    const inactive = { ...row, status: 'inactive' };
    const history = await records(`${house}/${caio.userId}`);
    expect(history.map(({ action, fields, before, after }) => [action, fields, before, after])).toEqual([
      ['create', null, null, active],
      ['update', ['status'], active, inactive],
      ['update', [], inactive, inactive],
      ['delete', ['deleted_at', 'deleted_by'], inactive, inactive],
    ]);
    const [authors] = await admin`
      select created_by, updated_by, deleted_by, deleted_at > now() - interval '1 minute' as recent
      from public.workspace_members where workspace_id = ${house} and user_id = ${caio.userId}`;
    expect(authors).toEqual({
      created_by: ana.userId,
      updated_by: ana.userId,
      deleted_by: ana.userId,
      recent: true,
    });
  });

  it('quem chama não escolhe autor, data, chave nem ambiente', async () => {
    const attempt = (values: object) =>
      expect(
        inWorkspace(
          ana,
          house,
          (r) => r.update('workspaceMembers', values as never, { userId: bruno.userId }),
          database,
        ),
      ).rejects.toThrow(/preenchida pelo repositório|não muda depois de criada/);

    for (const column of ['createdBy', 'updatedBy', 'deletedBy', 'createdAt', 'updatedAt', 'deletedAt']) {
      await attempt({ [column]: null });
    }
    await attempt({ userId: ana.userId });
    await attempt({ workspaceId: crypto.randomUUID() });
    await expect(
      inWorkspace(
        ana,
        house,
        (r) =>
          r.create('workspaceMembers', {
            userId: crypto.randomUUID(),
            createdBy: bruno.userId,
          } as never),
        database,
      ),
    ).rejects.toThrow('preenchida pelo repositório');
  });

  // Mesmo com um erro no nosso código, a permissão do banco não deixa.
  it('nem sem o repositório o backend apaga de verdade ou mexe nos históricos', async () => {
    const attempt = (operation: Promise<unknown>) =>
      expect(operation).rejects.toMatchObject(PERMISSION_DENIED);

    await attempt(database.delete(workspaceMembers).execute());
    await attempt(database.execute(sqlFragment`truncate public.workspace_members cascade`));
    await attempt(database.select().from(auditLogs).execute());
    await attempt(database.update(auditLogs).set({ actorId: null }).execute());
    await attempt(database.delete(auditLogs).execute());
    await attempt(database.delete(securityEvents).execute());
    await attempt(database.update(companyMembers).set({ role: 'company_admin' }).execute());
  });

  it('operação desfeita não deixa mudança nem registro', async () => {
    const before = (await records(ana.userId)).length;

    const failure = asUser(
      ana,
      async (repository) => {
        expect(await repository.update('profiles', { name: 'Pela Metade' }, {})).toBe(1);
        throw new Error('falha no meio');
      },
      { connection: database },
    );

    await expect(failure).rejects.toThrow('falha no meio');
    expect(await records(ana.userId)).toHaveLength(before);
    const [{ name }] = await admin`select name from public.profiles where auth_user_id = ${ana.userId}`;
    expect(name).not.toBe('Pela Metade');
  });

  it('duas alterações ao mesmo tempo registram a sequência certa', async () => {
    const twoConnections = createDatabase(inject('backendUrl'), { max: 2 });
    const filter = { userId: bruno.userId };
    try {
      let release = () => {};
      const waiting = new Promise<void>((resolve) => (release = resolve));
      let markUpdated = () => {};
      const firstUpdated = new Promise<void>((resolve) => (markUpdated = resolve));
      const first = inWorkspace(
        ana,
        house,
        async (r) => {
          await r.update('workspaceMembers', { status: 'inactive' }, filter);
          markUpdated();
          await waiting;
        },
        twoConnections,
      );
      await firstUpdated;
      const second = inWorkspace(
        ana,
        house,
        (r) => r.update('workspaceMembers', { status: 'active' }, filter),
        twoConnections,
      );
      await waitForLock(admin, 'workspace_members');
      release();
      await Promise.all([first, second]);
    } finally {
      await twoConnections.$client.end();
    }

    // Sem a trava, a segunda leria "active" e registraria que nada mudou.
    const latest = (await records(`${house}/${bruno.userId}`)).slice(-2);
    expect(latest.map(({ before, after }) => [before.status, after.status]).sort()).toEqual([
      ['active', 'inactive'],
      ['inactive', 'active'],
    ]);
  });
});
