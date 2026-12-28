import postgres from 'postgres';
import { inject } from 'vitest';

/**
 * Conexão administrativa direta com o banco local, sem passar pela API.
 * Só para o que a API não alcança: preparar dados fechados e testar transações simultâneas.
 */
export const conectarAoBanco = () => postgres(inject('bancoUrl'), { onnotice: () => {} });

/** Faz `auth.uid()` devolver este usuário até o fim da transação, como numa chamada com o token dele. */
export async function assumirSessao(sql: postgres.ISql, usuarioId: string) {
  await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: usuarioId })}, true)`;
}
