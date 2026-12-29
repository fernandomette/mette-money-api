import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, inject } from 'vitest';
import type { Identidade } from '../../../src/autenticacao.ts';
import { criarUsuarioFicticio } from './usuarios';

/**
 * Conexão administrativa direta com o banco local, sem passar pela API nem pelo repositório.
 * Só para preparar dados e conferir o que ficou gravado.
 */
export const conectarAoBanco = () => postgres(inject('bancoUrl'), { onnotice: () => {} });

/**
 * Aprova um login em um dispositivo novo, como o fluxo do card #9 fará, e devolve o dispositivo.
 * Serve só para os testes: a credencial é sorteada e ninguém a guarda.
 */
export async function aprovarSessao(sql: postgres.Sql, usuarioId: string, sessaoId: string) {
  const [{ id }] = await sql`
    insert into private.user_devices (user_id, nome, tipo, credential_hash, verified_at)
    values (${usuarioId}, 'Aparelho Fictício', 'computador', ${randomBytes(32)}, now()) returning id`;
  await sql`insert into private.device_sessions (user_id, device_id, session_id)
            values (${usuarioId}, ${id}, ${sessaoId})`;
  return id as string;
}

/** Login já aprovado, sem token, para os testes que não passam por uma rota. */
export async function sessaoAprovada(sql: postgres.Sql, usuarioId: string): Promise<Identidade> {
  const sessaoId = randomUUID();
  await aprovarSessao(sql, usuarioId, sessaoId);
  return { usuarioId, sessaoId, emailConfirmado: null, requestId: randomUUID() };
}

/** Pessoa nova com perfil ativo e login aprovado. O e-mail sai em `emailConfirmado`. */
export async function criarPessoa(sql: postgres.Sql, nome = 'Pessoa Fictícia'): Promise<Identidade> {
  const { id, email } = await criarUsuarioFicticio();
  await sql`insert into public.profiles (auth_user_id, nome) values (${id}, ${nome})`;
  return { ...(await sessaoAprovada(sql, id)), emailConfirmado: email };
}

/** Companhia nova, com as pessoas e o papel de cada uma. */
export async function criarCompanhia(
  sql: postgres.Sql,
  pessoas: [Identidade, 'administrador' | 'membro'][],
  criador = pessoas[0][0],
) {
  const id = randomUUID();
  await sql`insert into public.companies (id, nome, created_by)
            values (${id}, 'Família Fictícia', ${criador.usuarioId})`;
  for (const [pessoa, papel] of pessoas) {
    await sql`insert into public.company_members (company_id, user_id, role)
              values (${id}, ${pessoa.usuarioId}, ${papel})`;
  }
  return id;
}

/** Ambiente novo na companhia, liberado para estes membros. */
export async function criarAmbiente(
  sql: postgres.Sql,
  companhiaId: string,
  criador: Identidade | null,
  membros: Identidade[] = [],
  nome = 'Casa Fictícia',
) {
  const id = randomUUID();
  await sql`insert into public.workspaces (id, nome, company_id, created_by)
            values (${id}, ${nome}, ${companhiaId}, ${criador?.usuarioId ?? null})`;
  for (const { usuarioId } of membros) {
    await sql`insert into public.workspace_members (workspace_id, user_id) values (${id}, ${usuarioId})`;
  }
  return id;
}

/** Espera até que uma consulta do backend nesta tabela esteja presa na trava de outra transação. */
export const esperarTrava = (sql: postgres.Sql, tabela: string) =>
  expect
    .poll(async () => {
      const presas = await sql`
        select pid from pg_stat_activity
        where usename = 'app_backend' and cardinality(pg_blocking_pids(pid)) > 0
          and query like ${`%"${tabela}"%`}`;
      return presas.length;
    })
    .toBeGreaterThan(0);
