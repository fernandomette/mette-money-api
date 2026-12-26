import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assumirSessao, conectarAoBanco } from './apoio/banco';
import {
  apagarUsuarioFicticio,
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const SCHEMA_NAO_EXPOSTO = 'PGRST106';
const FUNCAO_NAO_ENCONTRADA = 'PGRST202';

describe('ambientes e convites', () => {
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
      await tx`insert into public.workspaces (id, nome, owner_id)
               values (${ambienteId}, 'Casa Fictícia', ${ana.id})`;
      await tx`insert into public.workspace_members (workspace_id, user_id, role)
               values (${ambienteId}, ${ana.id}, 'proprietario')`;
    });
  });

  afterAll(async () => {
    const usuarios = [ana, bruno].filter(Boolean);
    await sql.begin(async (tx) => {
      await tx`delete from private.workspace_invitations where workspace_id = ${ambienteId}`;
      await tx`delete from public.workspace_members where workspace_id = ${ambienteId}`;
      await tx`delete from public.workspaces where id = ${ambienteId}`;
      await tx`delete from public.profiles where auth_user_id = any(${usuarios.map((u) => u.id)})`;
    });
    await sql.end();
    for (const usuario of usuarios) await apagarUsuarioFicticio(usuario);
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

    const vinculos = await sql`select role, status from public.workspace_members
                               where workspace_id = ${ambienteId} and user_id = ${bruno.id}`;
    expect([...vinculos]).toEqual([{ role: 'membro', status: 'ativo' }]);
  });

  // As mesmas chamadas que alguém faria com o token do app em mãos.
  it('pela API, nem a proprietária lê ou altera ambientes e vínculos', async () => {
    const sessao = await entrarComo(ana);

    for (const tabela of ['workspaces', 'workspace_members']) {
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
