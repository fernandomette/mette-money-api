import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conectarAoBanco } from './apoio/banco';
import {
  apagarUsuarioFicticio,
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
    if (ana) {
      await sql.begin(async (tx) => {
        await tx`delete from private.device_sessions where user_id = ${ana.id}`;
        await tx`delete from private.user_devices where user_id = ${ana.id}`;
        await tx`delete from public.profiles where auth_user_id = ${ana.id}`;
      });
      await apagarUsuarioFicticio(ana);
    }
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

  // Base do card #9: o banco reconhece a sessão pelo `session_id` do token de login verdadeiro.
  it('a liberação segue o session_id do token e some quando a pessoa sai da conta', async () => {
    const celular = await entrarComo(ana);
    const computador = await entrarComo(ana);
    const [{ id: dispositivoId }] = await sql`
      insert into private.user_devices (user_id, nome, tipo, credential_hash, verified_at)
      values (${ana.id}, 'Aparelho Fictício', 'outro', private.hash_token(private.gerar_token()), now())
      returning id`;
    for (const sessao of [celular, computador]) {
      await sql`insert into private.device_sessions (user_id, device_id, session_id)
                values (${ana.id}, ${dispositivoId}, ${await sessionIdDoToken(sessao)})`;
    }

    // O token é trocado a cada hora; a sessão, e portanto a liberação, continua a mesma.
    const antes = await sessionIdDoToken(celular);
    expect((await celular.auth.refreshSession()).error).toBeNull();
    expect(await sessionIdDoToken(celular)).toBe(antes);

    expect((await celular.auth.signOut({ scope: 'local' })).error).toBeNull();

    const restantes = await sql`select session_id from private.device_sessions where user_id = ${ana.id}`;
    expect([...restantes]).toEqual([{ session_id: await sessionIdDoToken(computador) }]);
  });
});

async function sessionIdDoToken(sessao: Awaited<ReturnType<typeof entrarComo>>) {
  const { data, error } = await sessao.auth.getClaims();
  if (error) throw error;
  if (!data) throw new Error('Sessão sem token.');
  return data.claims.session_id;
}
