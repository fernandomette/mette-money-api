import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assumirSessao, conectarAoBanco } from './apoio/banco';
import {
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const SCHEMA_NAO_EXPOSTO = 'PGRST106';
const FUNCAO_NAO_ENCONTRADA = 'PGRST202';

describe('ambientes e convites', () => {
  const companhiaId = randomUUID();
  const ambienteId = randomUUID();
  let sql: ReturnType<typeof conectarAoBanco>;
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;

  beforeAll(async () => {
    sql = conectarAoBanco();
    ana = await criarUsuarioFicticio();
    bruno = await criarUsuarioFicticio();
    await sql.begin(async (tx) => {
      await tx`insert into public.profiles (auth_user_id, nome)
               values (${ana.id}, 'Ana Fictícia'), (${bruno.id}, 'Bruno Fictício')`;
      await tx`insert into public.companies (id, nome) values (${companhiaId}, 'Família Fictícia')`;
      await tx`insert into public.company_members (company_id, user_id, role)
               values (${companhiaId}, ${ana.id}, 'administrador')`;
      await tx`insert into public.workspaces (id, nome, company_id)
               values (${ambienteId}, 'Casa Fictícia', ${companhiaId})`;
    });
  });

  afterAll(async () => {
    await sql.end();
  });

  // T05 no caso mais difícil: o segundo aceite começa antes de o primeiro terminar.
  it('dois aceites ao mesmo tempo criam um vínculo só', async () => {
    const [{ token }] = await sql`select private.gerar_token() as token`;
    await sql`insert into private.workspace_invitations (workspace_id, email, token_hash)
              values (${ambienteId}, ${bruno.email}, private.hash_token(${token}))`;

    const primeira = await sql.reserve();
    const segunda = await sql.reserve();
    try {
      for (const conexao of [primeira, segunda]) {
        await conexao`begin`;
        await assumirSessao(conexao, bruno.id);
      }
      const [{ pid }] = await segunda`select pg_backend_pid() as pid`;

      await primeira`select private.aceitar_convite(${token})`;
      // Sem `await`: esta chamada fica presa até a primeira transação terminar.
      const aceiteSimultaneo = segunda`select private.aceitar_convite(${token})`.then(
        () => 'aceito',
        (erro: Error) => erro.message,
      );
      await expect
        .poll(async () => (await sql`select pg_blocking_pids(${pid}) as por`)[0].por.length)
        .toBe(1);
      await primeira`commit`;

      expect(await aceiteSimultaneo).toBe('convite_invalido');
    } finally {
      for (const conexao of [primeira, segunda]) {
        await conexao`rollback`;
        conexao.release();
      }
    }

    const vinculos = await sql`
      select c.role, c.status, w.workspace_id from public.company_members c
      join public.workspace_members w using (user_id)
      where c.company_id = ${companhiaId} and c.user_id = ${bruno.id}`;
    expect([...vinculos]).toEqual([{ role: 'membro', status: 'ativo', workspace_id: ambienteId }]);
  });

  // As mesmas chamadas que alguém faria com o token do app em mãos.
  it('pela API, nem a administradora lê ou altera ambientes e vínculos', async () => {
    const sessao = await entrarComo(ana);

    for (const tabela of ['companies', 'company_members', 'workspaces', 'workspace_members']) {
      const { data, error } = await sessao.from(tabela).select('*');
      expect(error?.code).toBe(PERMISSAO_NEGADA);
      expect(data).toBeNull();
    }
    const { error } = await sessao
      .from('workspace_members')
      .insert({ workspace_id: ambienteId, user_id: bruno.id });
    expect(error?.code).toBe(PERMISSAO_NEGADA);
  });

  it('pela API, convites, autorizações e aceite não existem', async () => {
    const sessao = await entrarComo(ana);

    for (const tabela of ['workspace_invitations', 'workspace_creation_grants']) {
      const { error } = await sessao.schema('private').from(tabela).select('*');
      expect(error?.code).toBe(SCHEMA_NAO_EXPOSTO);
    }
    const { error } = await sessao.rpc('aceitar_convite', { p_token: 'x' });
    expect(error?.code).toBe(FUNCAO_NAO_ENCONTRADA);
  });
});
