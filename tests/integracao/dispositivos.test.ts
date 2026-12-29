import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import sair from '../../netlify/functions/sair.ts';
import verificacao from '../../netlify/functions/verificacao.ts';
import { aprovarSessao, conectarAoBanco } from './apoio/banco';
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

  const chamarSair = (sessao: Sessao) => comToken(sessao, sair, 'POST');

  // Base do card #9: a liberação é reconhecida pelo `session_id` do token de login verdadeiro.
  it('sair encerra a liberação deste login, e só dele, e o token deixa de valer', async () => {
    const [celular, computador] = [await entrarComo(ana), await entrarComo(ana)];
    const ids = [await sessionIdDoToken(celular), await sessionIdDoToken(computador)];
    for (const id of ids) await aprovarSessao(sql, ana.id, id);

    // O token é trocado a cada hora; a sessão, e portanto a liberação, continua a mesma.
    expect((await celular.auth.refreshSession()).error).toBeNull();
    expect(await sessionIdDoToken(celular)).toBe(ids[0]);

    const resposta = await chamarSair(celular);

    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({});
    const linhas = await sql`
      select id, session_id, revoked_at is null as aberta from private.device_sessions
      where session_id in ${sql(ids)} order by aberta`;
    expect(linhas.map(({ session_id, aberta }) => [session_id, aberta])).toEqual([
      [ids[0], false],
      [ids[1], true],
    ]);
    const registros = await sql`
      select actor_id, db_role, campos, request_id from private.audit_logs
      where entidade_id = ${linhas[0].id} and acao = 'alterar'`;
    expect([...registros]).toEqual([
      {
        actor_id: ana.id,
        db_role: 'app_backend',
        campos: ['revoked_at'],
        request_id: resposta.headers.get('x-request-id'),
      },
    ]);

    // Sair de novo com o mesmo token é recusado; o outro aparelho continua.
    expect((await chamarSair(celular)).status).toBe(401);
    expect((await comToken(computador, verificacao, 'GET')).status).toBe(200);
  });

  it('se o serviço de login falhar no meio, a liberação já foi encerrada e tentar de novo termina', async () => {
    const sessao = await entrarComo(ana);
    const id = await sessionIdDoToken(sessao);
    await aprovarSessao(sql, ana.id, id);
    const buscar = globalThis.fetch;
    const falha = vi.spyOn(globalThis, 'fetch').mockImplementation(async (alvo, opcoes) =>
      String(alvo instanceof Request ? alvo.url : alvo).includes('/logout')
        ? new Response('{}', { status: 500 })
        : buscar(alvo, opcoes),
    );
    try {
      const resposta = await chamarSair(sessao);
      expect(resposta.status).toBe(503);
      expect(await resposta.json()).toMatchObject({ erro: { codigo: 'login_indisponivel' } });
    } finally {
      falha.mockRestore();
    }
    const [linha] = await sql`select revoked_at is not null as encerrada from private.device_sessions
                              where session_id = ${id}`;
    expect(linha).toEqual({ encerrada: true });

    expect((await chamarSair(sessao)).status).toBe(200);
    expect((await comToken(sessao, verificacao, 'GET')).status).toBe(401);
  });

  it('quem não tem aparelho aprovado ou foi inativado também consegue sair', async () => {
    const semAparelho = await entrarComo(ana);
    expect((await chamarSair(semAparelho)).status).toBe(200);
    expect((await comToken(semAparelho, verificacao, 'GET')).status).toBe(401);

    const inativa = await entrarComo(ana);
    const id = await sessionIdDoToken(inativa);
    await aprovarSessao(sql, ana.id, id);
    await sql`update public.profiles set status = 'inativo' where auth_user_id = ${ana.id}`;
    try {
      expect((await comToken(inativa, verificacao, 'GET')).status).toBe(403);
      expect((await chamarSair(inativa)).status).toBe(200);
    } finally {
      await sql`update public.profiles set status = 'ativo' where auth_user_id = ${ana.id}`;
    }
    const [linha] = await sql`select revoked_at is not null as encerrada from private.device_sessions
                              where session_id = ${id}`;
    expect(linha).toEqual({ encerrada: true });
  });
});

type Sessao = Awaited<ReturnType<typeof entrarComo>>;

async function comToken(sessao: Sessao, funcao: (req: Request) => Promise<Response>, method: string) {
  const { data } = await sessao.auth.getSession();
  const authorization = `Bearer ${data.session!.access_token}`;
  return funcao(new Request('http://127.0.0.1/api/teste', { method, headers: { authorization } }));
}

async function sessionIdDoToken(sessao: Awaited<ReturnType<typeof entrarComo>>) {
  const { data, error } = await sessao.auth.getClaims();
  if (error) throw error;
  if (!data) throw new Error('Sessão sem token.');
  return data.claims.session_id;
}
