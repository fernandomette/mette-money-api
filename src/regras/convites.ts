import type { Repositorio } from '../banco/repositorio.ts';
import { ErroDaApi } from '../http/erros.ts';
import { hashDoToken } from '../tokens.ts';

/**
 * Aceita o convite em nome de quem fez login e devolve o ambiente. Tudo ou nada. Chame com
 * `gravarSemAparelho`: quem aceita ainda pode não ter aparelho aprovado.
 *
 * O repositório só alcança convites enviados ao e-mail confirmado da pessoa. A trava faz o segundo de
 * dois aceites simultâneos esperar o primeiro e então não encontrar convite pendente.
 *
 * O convite ainda é para um ambiente; o card #6 o troca pelo convite para a companhia. Aqui ele cria o
 * vínculo com a companhia (`admin` vira administrador dela) e, para o membro, libera o ambiente.
 */
export async function aceitarConvite(repositorio: Repositorio, token: string) {
  const [perfil] = await repositorio.ler('profiles', ['authUserId']);
  const [convite] = await repositorio.ler(
    'workspaceInvitations',
    ['id', 'workspaceId', 'role', 'expiresAt', 'createdBy'],
    { tokenHash: hashDoToken(token), status: 'pendente' },
    { travar: true },
  );
  if (!perfil || !convite || convite.expiresAt <= new Date()) throw conviteInvalido();

  await repositorio.alterar('workspaceInvitations', { status: 'aceito' }, { id: convite.id });
  const aberto = await repositorio.abrirPeloConvite(convite.id);
  if (!aberto) throw conviteInvalido();
  const { ambiente, companhia } = aberto;
  const userId = perfil.authUserId;
  await exigirConviteDeAdministradorParaOMaster(companhia, convite.createdBy);

  const papel = convite.role === 'admin' ? 'administrador' : 'membro';
  const [atual] = await companhia.ler('companyMembers', ['role', 'status'], { userId }, { travar: true });
  // Quem já é membro ativo pode receber mais um ambiente, mas convite não troca o papel de ninguém.
  if (atual && !(papel === 'membro' && atual.role === 'membro' && atual.status === 'ativo')) {
    throw vinculoJaExiste();
  }

  try {
    if (!atual) await companhia.criar('companyMembers', { userId, role: papel });
    if (papel === 'membro') {
      await ambiente.criar('workspaceMembers', { userId });
    }
  } catch (erro) {
    // Vínculo pausado ou retirado também não volta por convite. O erro desfaz a transação, e o convite
    // continua pendente.
    if (((erro as Error).cause as { code?: string } | undefined)?.code === '23505') {
      throw vinculoJaExiste();
    }
    throw erro;
  }
  return convite.workspaceId;
}

/**
 * O Master não entra sozinho na companhia de outra pessoa, com nenhum papel, porque membro também vê
 * dados financeiros (D36): o convite precisa ter vindo de quem é administrador dela agora.
 */
async function exigirConviteDeAdministradorParaOMaster(
  companhia: Repositorio,
  convidadoPor: string | null,
) {
  if (!(await companhia.souMaster())) return;
  const administradores = convidadoPor
    ? await companhia.ler('companyMembers', ['userId'], {
        userId: convidadoPor,
        role: 'administrador',
        status: 'ativo',
      })
    : [];
  if (administradores.length === 0) {
    throw new ErroDaApi(403, 'master_sem_convite', 'Só um administrador da companhia pode convidar você.');
  }
}

/** Um erro só para todos os motivos: não revela se o token existe nem de quem é. */
const conviteInvalido = () =>
  new ErroDaApi(404, 'convite_invalido', 'Este convite não é válido ou já foi usado.');

const vinculoJaExiste = () =>
  new ErroDaApi(409, 'vinculo_ja_existe', 'Você já tem vínculo com esta companhia ou ambiente.');
