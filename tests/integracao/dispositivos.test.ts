import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conectarAoBanco } from './apoio/banco';
import {
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const SCHEMA_NAO_EXPOSTO = 'PGRST106';

describe('dispositivos e segurança', () => {
  let sql: ReturnType<typeof conectarAoBanco>;
  let ana: UsuarioFicticio;

  beforeAll(async () => {
    sql = conectarAoBanco();
    ana = await criarUsuarioFicticio();
    await sql`insert into public.profiles (auth_user_id, nome) values (${ana.id}, 'Ana Fictícia')`;
  });

  afterAll(async () => {
    await sql.end();
  });

  it('pela API, as quatro tabelas não existem', async () => {
    const sessao = await entrarComo(ana);

    for (const tabela of ['user_devices', 'device_sessions', 'security_challenges', 'security_events']) {
      const { data, error } = await sessao.schema('private').from(tabela).select('*');
      expect(error?.code).toBe(SCHEMA_NAO_EXPOSTO);
      expect(data).toBeNull();
    }
  });

  const criarDispositivo = async () => {
    const [{ id }] = await sql`
      insert into private.user_devices (user_id, nome, tipo, credential_hash, verified_at)
      values (${ana.id}, 'Aparelho Fictício', 'outro', private.hash_token(private.gerar_token()), now())
      returning id`;
    return id as string;
  };

  // Base do card #9: o banco reconhece a sessão pelo `session_id` do token de login verdadeiro.
  it('a liberação segue o session_id do token e é encerrada quando a pessoa sai da conta', async () => {
    const celular = await entrarComo(ana);
    const computador = await entrarComo(ana);
    const dispositivoId = await criarDispositivo();
    for (const sessao of [celular, computador]) {
      await sql`insert into private.device_sessions (user_id, device_id, session_id)
                values (${ana.id}, ${dispositivoId}, ${await sessionIdDoToken(sessao)})`;
    }

    // O token é trocado a cada hora; a sessão, e portanto a liberação, continua a mesma.
    const antes = await sessionIdDoToken(celular);
    expect((await celular.auth.refreshSession()).error).toBeNull();
    expect(await sessionIdDoToken(celular)).toBe(antes);

    expect((await celular.auth.signOut({ scope: 'local' })).error).toBeNull();

    // A linha do celular continua lá, encerrada. A do computador segue valendo.
    const linhas = await sql`
      select id, session_id, revoked_at is null as aberta from private.device_sessions
      where device_id = ${dispositivoId} order by aberta`;
    expect(linhas.map(({ session_id, aberta }) => ({ session_id, aberta }))).toEqual([
      { session_id: antes, aberta: false },
      { session_id: await sessionIdDoToken(computador), aberta: true },
    ]);

    // Quem encerrou foi o serviço de login, que não informa usuário: o registro mostra isso.
    const registros = await sql`
      select actor_id, db_role, campos from private.audit_logs
      where entidade_id = ${linhas[0].id} and acao = 'alterar'`;
    expect([...registros]).toEqual([
      { actor_id: null, db_role: 'supabase_auth_admin', campos: ['revoked_at'] },
    ]);
  });

  // Sem a trava em `conferir_sessao`, a linha criada durante a saída ficaria aberta para sempre.
  it('sair da conta enquanto a sessão está sendo liberada também encerra a linha', async () => {
    const sessionId = await sessionIdDoToken(await entrarComo(ana));
    const dispositivoId = await criarDispositivo();
    const liberacao = await sql.reserve();
    const saida = await sql.reserve();
    try {
      await liberacao`begin`;
      await liberacao`insert into private.device_sessions (user_id, device_id, session_id)
                      values (${ana.id}, ${dispositivoId}, ${sessionId})`;
      const [{ pid }] = await saida`select pg_backend_pid() as pid`;
      // Sem `await`: a saída fica presa até a liberação terminar.
      const saindo = saida`delete from auth.sessions where id = ${sessionId}`.execute();
      await expect
        .poll(async () => (await sql`select pg_blocking_pids(${pid}) as por`)[0].por.length)
        .toBe(1);
      await liberacao`commit`;
      await saindo;
    } finally {
      await liberacao`rollback`;
      liberacao.release();
      saida.release();
    }

    const linhas = await sql`select revoked_at is not null as encerrada from private.device_sessions
                             where session_id = ${sessionId}`;
    expect([...linhas]).toEqual([{ encerrada: true }]);
  });
});

async function sessionIdDoToken(sessao: Awaited<ReturnType<typeof entrarComo>>) {
  const { data, error } = await sessao.auth.getClaims();
  if (error) throw error;
  if (!data) throw new Error('Sessão sem token.');
  return data.claims.session_id;
}
