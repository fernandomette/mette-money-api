import { eq, sql } from 'drizzle-orm';
import type { Identidade } from '../autenticacao.ts';
import { lerConfiguracao } from '../config.ts';
import { ErroDaApi } from '../http/erros.ts';
import { type Banco, criarBanco, type Transacao } from './conexao.ts';
import { profiles } from './tabelas.ts';

let banco: Banco | undefined;

/** Uma conexão por processo, aberta só quando a primeira rota precisa dela. */
const bancoDoBackend = () => (banco ??= criarBanco(lerConfiguracao().DATABASE_URL));

/**
 * Único caminho das rotas até o banco: abre uma transação, informa quem está agindo e em qual chamada
 * e executa a operação. Os gatilhos de autoria e de auditoria leem esses dois valores. Se algo
 * falhar, tudo é desfeito.
 *
 * Conta inativa para aqui, em qualquer rota, mesmo com login ainda válido: a resposta é 403
 * `conta_inativa`, e o app deve encerrar a sessão. Sem perfil, segue: é quem ainda está no cadastro.
 *
 * O `true` do `set_config` faz os valores valerem só até o fim desta transação. Sem ele, ficariam
 * na conexão, que é reaproveitada, e a próxima chamada agiria em nome da pessoa errada.
 */
export function comoUsuario<T>(
  { usuarioId, sessaoId, requestId }: Identidade,
  operacao: (tx: Transacao) => Promise<T>,
  conexao: Banco = bancoDoBackend(),
): Promise<T> {
  // Mesmo formato que `auth.uid()`, usado nas regras de RLS, já sabe ler.
  const identidade = JSON.stringify({ sub: usuarioId, session_id: sessaoId });

  return conexao.transaction(async (tx) => {
    await tx.execute(sql`
      select set_config('request.jwt.claims', ${identidade}, true),
             set_config('app.request_id', ${requestId}, true)`);
    const [perfil] = await tx
      .select({ status: profiles.status })
      .from(profiles)
      .where(eq(profiles.authUserId, usuarioId));
    if (perfil?.status === 'inativo') {
      throw new ErroDaApi(403, 'conta_inativa', 'Sua conta está inativa. Fale com a administração.');
    }
    return operacao(tx);
  });
}
