import type { Repositorio } from '../banco/repositorio.ts';
import { ErroDaApi } from '../http/erros.ts';
import { hashDoToken } from '../tokens.ts';

/**
 * Aceita o convite em nome de quem fez login e devolve o ambiente. Tudo ou nada. Chame com
 * `gravarSemAparelho`: quem aceita ainda pode não ter aparelho aprovado.
 *
 * O repositório só alcança convites enviados ao e-mail confirmado da pessoa. A trava faz o segundo de
 * dois aceites simultâneos esperar o primeiro e então não encontrar convite pendente.
 */
export async function aceitarConvite(repositorio: Repositorio, token: string) {
  const [perfil] = await repositorio.ler('profiles', ['authUserId']);
  const [convite] = await repositorio.ler(
    'workspaceInvitations',
    ['id', 'workspaceId', 'role', 'expiresAt'],
    { tokenHash: hashDoToken(token), status: 'pendente' },
    { travar: true },
  );
  if (!perfil || !convite || convite.expiresAt <= new Date()) throw conviteInvalido();

  await repositorio.alterar('workspaceInvitations', { status: 'aceito' }, { id: convite.id });
  const ambiente = await repositorio.abrirPeloConvite(convite.id);
  if (!ambiente) throw conviteInvalido();

  try {
    await ambiente.criar('workspaceMembers', {
      workspaceId: convite.workspaceId,
      userId: perfil.authUserId,
      role: convite.role,
    });
  } catch (erro) {
    // Quem já tem vínculo, mesmo inativo ou apagado, não muda de papel nem volta por convite. O erro
    // desfaz a transação, e o convite continua pendente.
    if (((erro as Error).cause as { code?: string } | undefined)?.code === '23505') {
      throw new ErroDaApi(409, 'vinculo_ja_existe', 'Você já tem vínculo com este ambiente.');
    }
    throw erro;
  }
  return convite.workspaceId;
}

/** Um erro só para todos os motivos: não revela se o token existe nem de quem é. */
const conviteInvalido = () =>
  new ErroDaApi(404, 'convite_invalido', 'Este convite não é válido ou já foi usado.');
