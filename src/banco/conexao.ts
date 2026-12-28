import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

/**
 * Abre a conexão. As rotas não usam isto direto: elas chamam `comoUsuario`, que garante a transação
 * e a identidade.
 */
export function criarBanco(url: string, opcoes: { max?: number } = {}) {
  return drizzle({
    client: postgres(url, {
      max: opcoes.max ?? 5,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    }),
  });
}

export type Banco = ReturnType<typeof criarBanco>;
export type Transacao = Parameters<Parameters<Banco['transaction']>[0]>[0];
