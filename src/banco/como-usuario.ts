import { sql } from 'drizzle-orm';
import type { Identidade } from '../autenticacao.ts';
import { lerConfiguracao } from '../config.ts';
import { type Banco, criarBanco, type Transacao } from './conexao.ts';

let banco: Banco | undefined;

/** Uma conexão por processo, aberta só quando a primeira rota precisa dela. */
const bancoDoBackend = () => (banco ??= criarBanco(lerConfiguracao().DATABASE_URL));

/**
 * Único caminho das rotas até o banco: abre uma transação, informa quem está agindo e executa a
 * operação. Se algo falhar, tudo é desfeito.
 *
 * O `true` do `set_config` faz a identidade valer só até o fim desta transação. Sem ele, ela ficaria
 * na conexão, que é reaproveitada, e a próxima chamada agiria em nome da pessoa errada.
 */
export function comoUsuario<T>(
  { usuarioId, sessaoId }: Identidade,
  operacao: (tx: Transacao) => Promise<T>,
  conexao: Banco = bancoDoBackend(),
): Promise<T> {
  // Mesmo formato que `auth.uid()`, usado nas regras de RLS, já sabe ler.
  const identidade = JSON.stringify({ sub: usuarioId, session_id: sessaoId });

  return conexao.transaction(async (tx) => {
    await tx.execute(sql`select set_config('request.jwt.claims', ${identidade}, true)`);
    return operacao(tx);
  });
}
