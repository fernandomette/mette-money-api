import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

/**
 * Abre a conexão. As rotas não usam isto direto: elas chamam `asUser`, que garante a transação
 * e a identidade.
 */
export function createDatabase(url: string, options: { max?: number } = {}) {
  return drizzle({
    client: postgres(url, {
      max: options.max ?? 5,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    }),
  });
}

export type Database = ReturnType<typeof createDatabase>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
