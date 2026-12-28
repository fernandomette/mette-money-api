import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { inject } from 'vitest';
import type { Identidade } from '../../../src/autenticacao.ts';

/**
 * Conexão administrativa direta com o banco local, sem passar pela API.
 * Só para o que a API não alcança: preparar dados fechados e testar transações simultâneas.
 */
export const conectarAoBanco = () => postgres(inject('bancoUrl'), { onnotice: () => {} });

/** Faz `auth.uid()` devolver este usuário até o fim da transação, como numa chamada com o token dele. */
export async function assumirSessao(sql: postgres.ISql, usuarioId: string) {
  await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: usuarioId })}, true)`;
}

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

/** Login já aprovado, criado direto no banco, para os testes que não precisam do token. */
export async function sessaoAprovada(sql: postgres.Sql, usuarioId: string): Promise<Identidade> {
  const sessaoId = randomUUID();
  await sql`insert into auth.sessions (id, user_id) values (${sessaoId}, ${usuarioId})`;
  await aprovarSessao(sql, usuarioId, sessaoId);
  return { usuarioId, sessaoId, requestId: randomUUID() };
}
