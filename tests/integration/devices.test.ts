import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import signOut from '../../netlify/functions/sign-out.ts';
import me from '../../netlify/functions/me.ts';
import { approveSession, connectToDatabase } from './support/database';
import {
  createFixtureUser,
  signInAs,
  type FixtureUser,
} from './support/users';

const SCHEMA_NOT_EXPOSED = 'PGRST106';

describe('dispositivos e segurança', () => {
  let sql: ReturnType<typeof connectToDatabase>;
  let ana: FixtureUser;

  beforeAll(async () => {
    sql = connectToDatabase();
    ana = await createFixtureUser();
    await sql`insert into public.profiles (auth_user_id, name) values (${ana.id}, 'Ana Fictícia')`;
  });

  afterAll(async () => {
    await sql.end();
  });

  it('pela API, as quatro tabelas não existem', async () => {
    const session = await signInAs(ana);

    for (const table of ['user_devices', 'device_sessions', 'security_challenges', 'security_events']) {
      const { data, error } = await session.schema('private').from(table).select('*');
      expect(error?.code).toBe(SCHEMA_NOT_EXPOSED);
      expect(data).toBeNull();
    }
  });

  const callSignOut = (session: Session) => withToken(session, signOut, 'POST');

  // Base do card #9: a liberação é reconhecida pelo `session_id` do token de login verdadeiro.
  it('sair encerra a liberação deste login, e só dele, e o token deixa de valer', async () => {
    const [phone, computer] = [await signInAs(ana), await signInAs(ana)];
    const ids = [await sessionIdFromToken(phone), await sessionIdFromToken(computer)];
    for (const id of ids) await approveSession(sql, ana.id, id);

    // O token é trocado a cada hora; a sessão, e portanto a liberação, continua a mesma.
    expect((await phone.auth.refreshSession()).error).toBeNull();
    expect(await sessionIdFromToken(phone)).toBe(ids[0]);

    const response = await callSignOut(phone);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    const rows = await sql`
      select id, session_id, revoked_at is null as is_open from private.device_sessions
      where session_id in ${sql(ids)} order by is_open`;
    expect(rows.map(({ session_id, is_open }) => [session_id, is_open])).toEqual([
      [ids[0], false],
      [ids[1], true],
    ]);
    const records = await sql`
      select actor_id, db_role, fields, request_id from private.audit_logs
      where entity_id = ${rows[0].id} and action = 'update'`;
    expect([...records]).toEqual([
      {
        actor_id: ana.id,
        db_role: 'app_backend',
        fields: ['revoked_at'],
        request_id: response.headers.get('x-request-id'),
      },
    ]);

    // Sair de novo com o mesmo token é recusado; o outro aparelho continua.
    expect((await callSignOut(phone)).status).toBe(401);
    expect((await withToken(computer, me, 'GET')).status).toBe(200);
  });

  it('se o serviço de login falhar no meio, a liberação já foi encerrada e tentar de novo termina', async () => {
    const session = await signInAs(ana);
    const id = await sessionIdFromToken(session);
    await approveSession(sql, ana.id, id);
    const originalFetch = globalThis.fetch;
    const failure = vi.spyOn(globalThis, 'fetch').mockImplementation(async (target, options) =>
      String(target instanceof Request ? target.url : target).includes('/logout')
        ? new Response('{}', { status: 500 })
        : originalFetch(target, options),
    );
    try {
      const response = await callSignOut(session);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: { code: 'login_unavailable' } });
    } finally {
      failure.mockRestore();
    }
    const [row] = await sql`select revoked_at is not null as is_ended from private.device_sessions
                              where session_id = ${id}`;
    expect(row).toEqual({ is_ended: true });

    expect((await callSignOut(session)).status).toBe(200);
    expect((await withToken(session, me, 'GET')).status).toBe(401);
  });

  it('quem não tem aparelho aprovado ou foi inativado também consegue sair', async () => {
    const withoutDevice = await signInAs(ana);
    expect((await callSignOut(withoutDevice)).status).toBe(200);
    expect((await withToken(withoutDevice, me, 'GET')).status).toBe(401);

    const inactiveSession = await signInAs(ana);
    const id = await sessionIdFromToken(inactiveSession);
    await approveSession(sql, ana.id, id);
    await sql`update public.profiles set status = 'inactive' where auth_user_id = ${ana.id}`;
    try {
      expect((await withToken(inactiveSession, me, 'GET')).status).toBe(403);
      expect((await callSignOut(inactiveSession)).status).toBe(200);
    } finally {
      await sql`update public.profiles set status = 'active' where auth_user_id = ${ana.id}`;
    }
    const [row] = await sql`select revoked_at is not null as is_ended from private.device_sessions
                              where session_id = ${id}`;
    expect(row).toEqual({ is_ended: true });
  });
});

type Session = Awaited<ReturnType<typeof signInAs>>;

async function withToken(session: Session, handler: (req: Request) => Promise<Response>, method: string) {
  const { data } = await session.auth.getSession();
  const authorization = `Bearer ${data.session!.access_token}`;
  return handler(new Request('http://127.0.0.1/api/test', { method, headers: { authorization } }));
}

async function sessionIdFromToken(session: Awaited<ReturnType<typeof signInAs>>) {
  const { data, error } = await session.auth.getClaims();
  if (error) throw error;
  if (!data) throw new Error('Sessão sem token.');
  return data.claims.session_id;
}
