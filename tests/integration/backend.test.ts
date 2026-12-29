import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { sql as sqlFragment } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createLocalServer } from '../../scripts/local-server.ts';
import { asUser } from '../../src/database/repository.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { profiles, userDevices, userPrivileges } from '../../src/database/tables.ts';
import type { Identity } from '../../src/authentication.ts';
import { connectToDatabase, approvedSession } from './support/database';
import {
  appClient,
  createFixtureUser,
  signInAs,
  type FixtureUser,
} from './support/users';

const PERMISSION_DENIED = '42501';
const rejected = { cause: { code: PERMISSION_DENIED } };

describe('backend com Drizzle e app_backend', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  /** Uma conexão só, para toda transação reaproveitar a mesma: nada pode passar de uma para outra. */
  let database: Database;
  let ana: FixtureUser;
  let bruno: FixtureUser;

  /** Sessões aprovadas: sem elas, ninguém altera nada. */
  const sessions = new Map<string, Identity>();
  const identityOf = (user: FixtureUser) => sessions.get(user.id)!;
  const nameInDatabase = async (user: FixtureUser) =>
    (await admin`select name from public.profiles where auth_user_id = ${user.id}`)[0].name;

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 1 });
    ana = await createFixtureUser();
    bruno = await createFixtureUser();
    await admin`insert into public.profiles (auth_user_id, name)
                values (${ana.id}, 'Ana Fictícia'), (${bruno.id}, 'Bruno Fictício')`;
    for (const { id } of [ana, bruno]) sessions.set(id, await approvedSession(admin, id));
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  describe('no banco, pelo repositório', () => {
    const readProfile = (user: FixtureUser, filter = {}, connection = database) =>
      asUser(identityOf(user), (r) => r.read('profiles', ['authUserId'], filter), { connection });
    const changeName = (user: FixtureUser, name: string, filter = {}) =>
      asUser(identityOf(user), (r) => r.update('profiles', { name }, filter), { connection: database });

    it('sem filtro, Ana lê e altera só a própria linha', async () => {
      expect(await readProfile(ana)).toEqual([{ authUserId: ana.id }]);
      expect(await changeName(ana, 'Ana Alterada')).toBe(1);
      expect(await nameInDatabase(ana)).toBe('Ana Alterada');
      expect(await nameInDatabase(bruno)).toBe('Bruno Fictício');
    });

    it('pedindo a linha de Bruno pelo id, Ana não lê nem altera', async () => {
      const brunos = { authUserId: bruno.id };

      expect(await readProfile(ana, brunos)).toEqual([]);
      expect(await changeName(ana, 'Invadido', brunos)).toBe(0);
      expect(await nameInDatabase(bruno)).toBe('Bruno Fictício');
    });

    it('conta inativa é recusada antes de qualquer operação', async () => {
      await admin`update public.profiles set status = 'inactive' where auth_user_id = ${bruno.id}`;
      try {
        let executed = false;
        const request = asUser(identityOf(bruno), async () => (executed = true), { connection: database });
        await expect(request).rejects.toMatchObject({ status: 403, code: 'inactive_account' });
        expect(executed).toBe(false);
      } finally {
        await admin`update public.profiles set status = 'active' where auth_user_id = ${bruno.id}`;
      }
    });

    it('perfil apagado não é lido nem alterado', async () => {
      const caio = await createFixtureUser();
      await admin`insert into public.profiles (auth_user_id, name) values (${caio.id}, 'Caio Fictício')`;
      sessions.set(caio.id, await approvedSession(admin, caio.id));
      expect(await readProfile(caio)).toHaveLength(1);
      expect(await changeName(caio, 'Outro')).toBe(1);

      await admin`update public.profiles set deleted_at = now() where auth_user_id = ${caio.id}`;

      expect(await readProfile(caio)).toEqual([]);
      await expect(changeName(caio, 'De Novo')).rejects.toMatchObject({ code: 'session_not_approved' });
    });

    it('chamadas simultâneas de pessoas diferentes não se misturam', async () => {
      const severalConnections = createDatabase(inject('backendUrl'), { max: 3 });
      try {
        const people = Array.from({ length: 30 }, (_, i) => (i % 2 ? ana : bruno));
        const results = await Promise.all(people.map((person) => readProfile(person, {}, severalConnections)));

        expect(results).toEqual(people.map(({ id }) => [{ authUserId: id }]));
      } finally {
        await severalConnections.$client.end();
      }
    });
  });

  // Mesmo com um erro no nosso código, o usuário do banco limita o estrago.
  describe('no banco, sem passar pelo repositório', () => {
    it.each(['postgres', 'service_role', 'authenticated', 'supabase_admin'])(
      'não assume o papel %s',
      async (role) => {
        await expect(database.execute(sqlFragment.raw(`set role ${role}`))).rejects.toMatchObject(rejected);
      },
    );

    it('não muda status, não apaga e não alcança o que não foi liberado', async () => {
      const attempt = (operation: PromiseLike<unknown>) =>
        expect(Promise.resolve(operation)).rejects.toMatchObject(rejected);

      await attempt(database.update(profiles).set({ status: 'inactive' }));
      await attempt(database.delete(profiles));
      await attempt(database.select().from(userPrivileges));
      await attempt(database.select().from(userDevices));
      await attempt(database.execute(sqlFragment`select email from auth.users`));
      await attempt(database.execute(sqlFragment`alter table public.profiles add column x int`));
      await attempt(database.execute(sqlFragment`create table public.x ()`));
    });
  });

  // Como o app fará: login no Supabase e chamada HTTP com o token.
  describe('pela rota /api/me', () => {
    let server: Awaited<ReturnType<typeof createLocalServer>>;
    let url: string;

    beforeAll(async () => {
      server = await createLocalServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/me`;
    });

    afterAll(() => new Promise((resolve) => server.close(resolve)));

    const call = (token?: string, parameters = '') =>
      fetch(url + parameters, { headers: token ? { authorization: `Bearer ${token}` } : {} });

    async function login(user: FixtureUser) {
      const client = await signInAs(user);
      const { data } = await client.auth.getSession();
      return { client, token: data.session!.access_token };
    }

    it('devolve o perfil de quem fez login', async () => {
      const { token } = await login(bruno);
      const response = await call(token);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        user: { id: bruno.id, profile: { name: 'Bruno Fictício', status: 'active' } },
      });
    });

    it('quem é inativado com o app aberto é barrado na chamada seguinte', async () => {
      const { token } = await login(bruno);
      expect((await call(token)).status).toBe(200);

      await admin`update public.profiles set status = 'inactive' where auth_user_id = ${bruno.id}`;
      try {
        const response = await call(token);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: { code: 'inactive_account' } });
      } finally {
        await admin`update public.profiles set status = 'active' where auth_user_id = ${bruno.id}`;
      }
    });

    it('recusa mandar o id de outra pessoa', async () => {
      const { token } = await login(ana);

      expect((await call(token, `?user_id=${bruno.id}`)).status).toBe(422);
    });

    it('sem token, com token inventado ou adulterado, responde 401', async () => {
      const { token } = await login(ana);
      const [header, , signature] = token.split('.');
      const brunos = Buffer.from(
        JSON.stringify({ sub: bruno.id, session_id: randomUUID(), exp: 4102444800 }),
      ).toString('base64url');

      for (const invalid of [undefined, 'abc', 'a.b.c', `${header}.${brunos}.${signature}`]) {
        const response = await call(invalid);
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ error: { code: 'unauthenticated' } });
      }
    });

    it('a chave pública do app não vale como login', async () => {
      expect((await call(inject('publishableKey'))).status).toBe(401);
    });

    it('token de quem já saiu da conta deixa de valer na hora', async () => {
      const { client, token } = await login(ana);
      expect((await call(token)).status).toBe(200);

      await client.auth.signOut();

      expect((await call(token)).status).toBe(401);
    });
  });

  it('pela API do Supabase, o app não lê nem altera a tabela, com ou sem login', async () => {
    for (const client of [appClient(), await signInAs(ana)]) {
      const result = await client.from('profiles').select('*');
      const updated = await client.from('profiles').update({ name: 'X' }).eq('auth_user_id', ana.id);

      expect(result.error?.code).toBe(PERMISSION_DENIED);
      expect(updated.error?.code).toBe(PERMISSION_DENIED);
    }
  });
});
