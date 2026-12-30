import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { type Identity, identify } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asUser, inWorkspace, type Repository } from '../../src/database/repository.ts';
import { validate } from '../../src/http/errors.ts';
import { route } from '../../src/http/route.ts';
import { changePersonStatus, removePerson } from '../../src/rules/members.ts';
import { approveSession, connectToDatabase, createWorkspace, createCompany, createPerson } from './support/database';
import { filesClient, appClient, createFixtureUser, signInAs } from './support/users';

const PERMISSION_DENIED = '42501';
const SCHEMA_NOT_EXPOSED = 'PGRST106';

type Client = ReturnType<typeof appClient>;

// T01: a Ana, com login verdadeiro e sessão aprovada, tenta alcançar o ambiente do Bruno.
// Casa é da companhia da Ana e do Davi; Sítio, da companhia do Bruno. Caio é membro das duas, com os dois
// ambientes liberados; Mia, Super Admin Master sem vínculo; Fábio foi retirado da companhia da Ana.
describe('isolamento entre ambientes', () => {
  let family: string;
  let other: string;
  let house: string;
  let retreat: string;
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let app: Client;
  let token: string;
  let ana: Identity;
  let bruno: Identity;
  let caio: Identity;
  let davi: Identity;
  let mia: Identity;
  let fabio: Identity;

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 1 });
    const anaUser = await createFixtureUser();
    await admin`insert into public.profiles (auth_user_id, name) values (${anaUser.id}, 'Ana Fictícia')`;
    app = await signInAs(anaUser);
    token = (await app.auth.getSession()).data.session!.access_token;
    ana = await identify(request(randomUUID()), randomUUID());
    await approveSession(admin, ana.userId, ana.sessionId);
    [bruno, caio, davi, mia, fabio] = await Promise.all(
      Array.from({ length: 5 }, () => createPerson(admin)),
    );
    family = await createCompany(admin, [
      [ana, 'company_admin'],
      [davi, 'company_admin'],
      [caio, 'member'],
      [fabio, 'member'],
    ]);
    other = await createCompany(admin, [[bruno, 'company_admin'], [caio, 'member']]);
    house = await createWorkspace(admin, family, ana, [caio, fabio]);
    retreat = await createWorkspace(admin, other, bruno, [caio], 'Sítio Fictício');
    await admin`insert into private.user_privileges (auth_user_id, is_master) values (${mia.userId}, true)`;
    await admin`update public.company_members set deleted_at = now() where user_id = ${fabio.userId}`;
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  const request = (workspace: string) =>
    new Request(`http://127.0.0.1/api/test?workspace_id=${workspace}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  // Ainda não existe rota de ambiente. Esta usa as mesmas peças das próximas.
  const requestWorkspace = async (workspace: string) => {
    const response = await route('GET', async (req, requestId) => {
      const actor = await identify(req, requestId);
      const { workspace_id } = validate(
        z.strictObject({ workspace_id: z.uuid() }),
        Object.fromEntries(new URL(req.url).searchParams),
      );
      return inWorkspace(
        actor,
        workspace_id,
        async (repository) => ({
          workspaces: await repository.read('workspaces', ['name']),
          memberships: (await repository.read('workspaceMembers', ['userId'])).length,
        }),
        database,
      );
    })(request(workspace));
    return { status: response.status, body: await response.json() };
  };

  const names = () => new Map([[house, 'house'], [retreat, 'retreat']]);
  const mine = async (actor: Identity) =>
    (await asUser(actor, (repository) => repository.myWorkspaces(), { connection: database }))
      .map(({ id }) => names().get(id))
      .sort();
  /** Os ambientes que a pessoa consegue abrir, tentando os dois. */
  const openable = async (actor: Identity) => {
    const opened: (string | undefined)[] = [];
    for (const [id, name] of names()) {
      try {
        await inWorkspace(actor, id, async () => opened.push(name), database);
      } catch (error) {
        expect(error).toMatchObject({
          code: expect.stringMatching(/^(workspace_not_found|session_not_approved|inactive_account)$/),
        });
      }
    }
    return opened.sort();
  };
  const rows = (workspace: string) =>
    admin`select * from public.workspace_members where workspace_id = ${workspace} order by user_id`;

  describe('pelo backend', () => {
    it('trocar o workspace_id pelo de Bruno responde como se ele não existisse', async () => {
      expect(await requestWorkspace(house)).toEqual({
        status: 200,
        body: { workspaces: [{ name: 'Casa Fictícia' }], memberships: 2 },
      });
      const brunosWorkspace = await requestWorkspace(retreat);
      expect(brunosWorkspace).toMatchObject({ status: 404, body: { error: { code: 'workspace_not_found' } } });
      expect(await requestWorkspace(randomUUID())).toEqual(brunosWorkspace);
    });

    it('cada pessoa só alcança os próprios ambientes', async () => {
      const expected: [Identity, string[]][] = [
        [ana, ['house']],
        [bruno, ['retreat']],
        [caio, ['house', 'retreat']],
        [davi, ['house']],
        [mia, []],
        [fabio, []],
      ];
      for (const [person, workspaces] of expected) {
        expect(await mine(person)).toEqual(workspaces);
        expect(await openable(person)).toEqual(workspaces);
      }
    });

    // Cada caso muda uma condição, confere e desfaz.
    const change = async (table: string, column: string, value: string, where: string, id: string) => {
      const update = (newValue: string) =>
        admin.unsafe(`update ${table} set ${column} = ${newValue} where ${where}`, [id]);
      const [{ before }] = await admin.unsafe(
        `select quote_nullable(${column}) as before from ${table} where ${where}`,
        [id],
      );
      await update(value);
      return () => update(before);
    };
    it.each([
      ['vínculo inativo bloqueia só aquele ambiente', 'public.workspace_members', 'status', `'inactive'`, ['retreat']],
      ['vínculo apagado bloqueia só aquele ambiente', 'public.workspace_members', 'deleted_at', 'now()', ['retreat']],
      ['vínculo inativo com a companhia bloqueia só aquela', 'public.company_members', 'status', `'inactive'`, ['retreat']],
      ['vínculo apagado com a companhia bloqueia só aquela', 'public.company_members', 'deleted_at', 'now()', ['retreat']],
      ['companhia inativa bloqueia', 'public.companies', 'status', `'inactive'`, ['retreat']],
      ['companhia apagada bloqueia', 'public.companies', 'deleted_at', 'now()', ['retreat']],
      ['ambiente inativo bloqueia', 'public.workspaces', 'status', `'inactive'`, ['retreat']],
      ['ambiente apagado bloqueia', 'public.workspaces', 'deleted_at', 'now()', ['retreat']],
      ['perfil inativo bloqueia tudo', 'public.profiles', 'status', `'inactive'`, []],
      ['perfil apagado bloqueia tudo', 'public.profiles', 'deleted_at', 'now()', []],
      ['sessão encerrada bloqueia tudo', 'private.device_sessions', 'revoked_at', 'now()', []],
      ['aprovação vencida bloqueia tudo', 'private.device_sessions', 'expires_at', `created_at + interval '1 microsecond'`, []],
      ['dispositivo revogado bloqueia tudo', 'private.user_devices', 'revoked_at', 'now()', []],
      ['dispositivo não verificado bloqueia tudo', 'private.user_devices', 'verified_at', 'null', []],
    ])('%s', async (_, table, column, value, remaining) => {
      const where: Record<string, [string, string]> = {
        'public.workspace_members': [`user_id = '${caio.userId}' and workspace_id = $1`, house],
        'public.workspaces': ['id = $1', house],
        'public.companies': ['id = $1', family],
        'public.company_members': [`user_id = '${caio.userId}' and company_id = $1`, family],
        'public.profiles': ['auth_user_id = $1', caio.userId],
        'private.device_sessions': ['session_id = $1', caio.sessionId],
        'private.user_devices': ['user_id = $1', caio.userId],
      };
      expect(await openable(caio)).toEqual(['house', 'retreat']);
      const undo = await change(table, column, value, ...where[table]);
      try {
        expect(await openable(caio)).toEqual(remaining);
        if (column !== 'status' || table !== 'public.profiles') expect(await mine(caio)).toEqual(remaining);
        // As outras pessoas só perdem o acesso se o próprio ambiente ou a companhia parou.
        const everythingStopped = ['public.workspaces', 'public.companies'].includes(table);
        expect(await openable(ana)).toEqual(everythingStopped ? [] : ['house']);
      } finally {
        await undo();
      }
      expect(await openable(caio)).toEqual(['house', 'retreat']);
    });

    // T03: a senha certa não basta.
    it('outro login, sem dispositivo aprovado, só lê o próprio perfil e não grava', async () => {
      const withoutApproval = { ...ana, sessionId: randomUUID() };
      const withBrunosSession = { ...ana, sessionId: bruno.sessionId };

      for (const actor of [withoutApproval, withBrunosSession]) {
        expect(await mine(actor)).toEqual([]);
        expect(await openable(actor)).toEqual([]);
        const profiles = await asUser(actor, (r) => r.read('profiles', ['authUserId']), { connection: database });
        expect(profiles).toEqual([{ authUserId: ana.userId }]);
        await expect(
          asUser(actor, (r) => r.update('profiles', { name: 'Outro' }, {}), { connection: database }),
        ).rejects.toMatchObject({ code: 'session_not_approved' });
      }
    });

    it('nenhum filtro faz a consulta sair do ambiente aberto', async () => {
      const attempt = <T>(operation: (repository: Repository) => Promise<T>) =>
        inWorkspace(ana, house, operation, database);
      const before = await rows(retreat);
      const fromOutside = { workspaceId: retreat };

      expect(await attempt((r) => r.read('workspaceMembers', ['userId'], fromOutside))).toEqual([]);
      expect(await attempt((r) => r.read('workspaces', ['name'], { id: retreat }))).toEqual([]);
      // Convite é da companhia: de dentro de um ambiente, nem os dela aparecem.
      await expect(attempt((r) => r.read('companyInvitations', ['id']))).rejects.toThrow('não pode ser alcançada');
      expect(await attempt((r) => r.update('workspaceMembers', { status: 'inactive' }, fromOutside))).toBe(0);
      expect(await attempt((r) => r.delete('workspaceMembers', fromOutside))).toBe(0);
      expect(await attempt((r) => r.update('workspaceMembers', { status: 'active' }, { userId: bruno.userId }))).toBe(0);
      // Tabela da pessoa não é alcançada de dentro de um ambiente, nem a do ambiente fora dele.
      await expect(attempt((r) => r.read('deviceSessions', ['id']))).rejects.toThrow('não pode ser alcançada');
      await expect(
        asUser(ana, (r) => r.read('workspaceMembers', ['userId']), { connection: database }),
      ).rejects.toThrow('não pode ser alcançada');
      // Um valor que faltou não vira "sem filtro".
      await expect(
        attempt((r) => r.delete('workspaceMembers', { userId: undefined })),
      ).rejects.toThrow('sem valor');

      expect([...(await rows(retreat))]).toEqual([...before]);
    });

    it('linha criada fica no ambiente aberto, e pedir outro é recusado', async () => {
      const newcomer = await createPerson(admin);
      const create = (values: object) =>
        inWorkspace(ana, house, (r) => r.create('workspaceMembers', values as never), database);

      await expect(create({ workspaceId: retreat, userId: newcomer.userId })).rejects.toThrow('vêm do contexto');
      expect(await create({ userId: newcomer.userId })).toEqual({ workspaceId: house, userId: newcomer.userId });
    });
  });

  describe('administrar os membros do ambiente', () => {
    const pause = (actor: Identity, workspace: string, target: Identity) =>
      inWorkspace(actor, workspace, (r) => changePersonStatus(r, 'workspaceMembers', target.userId, 'inactive'), database);
    const remove = (actor: Identity, workspace: string, target: Identity) =>
      inWorkspace(actor, workspace, (r) => removePerson(r, 'workspaceMembers', target.userId), database);

    it('membro comum, Super Admin Master sem vínculo e quem é de fora não mudam nada', async () => {
      const before = [...(await rows(house)), ...(await rows(retreat))];

      for (const action of [pause, remove]) {
        await expect(action(caio, house, fabio)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(action(mia, house, caio)).rejects.toMatchObject({ code: 'workspace_not_found' });
        await expect(action(ana, retreat, caio)).rejects.toMatchObject({ code: 'workspace_not_found' });
        // Bruno existe, mas não na Casa.
        await expect(action(ana, house, bruno)).rejects.toMatchObject({ code: 'person_not_found' });
      }

      expect([...(await rows(house)), ...(await rows(retreat))]).toEqual(before);
    });

    it('administrador tira e devolve o ambiente de um membro, só na própria companhia', async () => {
      const newcomer = await createPerson(admin);
      for (const [company, workspace] of [[family, house], [other, retreat]]) {
        await admin`insert into public.company_members (company_id, user_id)
                    values (${company}, ${newcomer.userId})`;
        await admin`insert into public.workspace_members (workspace_id, user_id)
                    values (${workspace}, ${newcomer.userId})`;
      }

      await pause(davi, house, newcomer);
      expect(await openable(newcomer)).toEqual(['retreat']);
      await inWorkspace(davi, house, (r) => changePersonStatus(r, 'workspaceMembers', newcomer.userId, 'active'), database);
      expect(await openable(newcomer)).toEqual(['house', 'retreat']);
      await remove(davi, house, newcomer);
      expect(await openable(newcomer)).toEqual(['retreat']);

      const [row] = await admin`select deleted_by from public.workspace_members
                                  where workspace_id = ${house} and user_id = ${newcomer.userId}`;
      expect(row).toEqual({ deleted_by: davi.userId });
    });
  });

  // Os mesmos pedidos que alguém faria com a chave pública e o token do app em mãos.
  describe('direto no Supabase, com ou sem login', () => {
    const clients = () => [appClient(), app];

    it('nenhuma tabela do projeto é lida, criada, alterada ou apagada', async () => {
      const tables = await admin<{ schema: string; name: string; column: string }[]>`
        select n.nspname as schema, c.relname as name,
          (select attname from pg_attribute where attrelid = c.oid and attnum = 1) as "column"
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')`;
      expect(tables.length).toBeGreaterThanOrEqual(11);

      for (const client of clients()) {
        for (const { schema, name, column } of tables) {
          const table = () => client.schema(schema).from(name);
          const responses = await Promise.all([
            table().select('*'),
            table().insert({ [column]: randomUUID() } as never),
            table().update({ [column]: randomUUID() } as never).eq(column, retreat),
            table().delete().eq(column, retreat),
          ]);
          for (const { data, error } of responses) {
            expect(data).toBeNull();
            expect(error?.code, `${schema}.${name}`).toBe(
              schema === 'public' ? PERMISSION_DENIED : SCHEMA_NOT_EXPOSED,
            );
          }
        }
      }
    });

    it('o GraphQL não mostra nenhuma tabela', async () => {
      for (const authorization of [inject('publishableKey'), token]) {
        const response = await fetch(`${inject('apiUrl')}/graphql/v1`, {
          method: 'POST',
          headers: {
            apikey: inject('publishableKey'),
            authorization: `Bearer ${authorization}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ query: '{ __schema { types { name } } }' }),
        });
        expect(await response.text()).not.toMatch(/workspace|profile|device|audit/i);
      }
    });
  });

  describe('arquivos e tempo real', () => {
    it('nenhum arquivo é listado, baixado, enviado ou apagado', async () => {
      const files = filesClient();
      const bucket = `test-${randomUUID()}`;
      const name = `${retreat}/fixture.txt`;
      const content = new Blob(['conteudo ficticio'], { type: 'text/plain' });
      expect((await files.createBucket(bucket, { public: false })).error).toBeNull();
      try {
        expect((await files.from(bucket).upload(name, content)).error).toBeNull();

        for (const { storage } of [appClient(), app]) {
          expect((await storage.listBuckets()).data ?? []).toEqual([]);
          expect((await storage.from(bucket).list(retreat)).data ?? []).toEqual([]);
          expect((await storage.from(bucket).download(name)).data).toBeNull();
          expect((await storage.from(bucket).createSignedUrl(name, 60)).data).toBeNull();
          expect((await storage.from(bucket).upload(`${house}/x.txt`, content)).error).not.toBeNull();
          expect((await storage.createBucket(`x-${randomUUID()}`)).error).not.toBeNull();
          await storage.from(bucket).remove([name]);
        }
        // Continua lá: o pedido de apagar não teve efeito.
        expect((await files.from(bucket).download(name)).error).toBeNull();
      } finally {
        await files.emptyBucket(bucket);
        await files.deleteBucket(bucket);
      }
    });

    // A primeira conexão com o Realtime pode levar alguns segundos.
    it('canal privado é recusado e nenhuma tabela é transmitida', { timeout: 30_000 }, async () => {
      const attempt = async (client: Client) => {
        const privateChannel = client.channel(`workspace:${retreat}`, { config: { private: true } });
        const changes = client.channel(`changes-${randomUUID()}`);
        const responses = await Promise.all([
          new Promise((resolve) => privateChannel.subscribe((state, error) => resolve([state, error?.message]))),
          new Promise((resolve) =>
            changes
              .on('postgres_changes', { event: '*', schema: 'public' }, resolve)
              .on('system', {}, resolve)
              .subscribe(),
          ),
        ]);
        await client.removeAllChannels();
        return responses;
      };

      for (const [channel, broadcast] of await Promise.all([attempt(appClient()), attempt(app)])) {
        expect(channel).toEqual(['CHANNEL_ERROR', expect.stringContaining('Unauthorized')]);
        expect(broadcast).toMatchObject({
          status: 'error',
          message: expect.stringContaining('Unable to subscribe to changes'),
        });
      }
    });
  });
});
