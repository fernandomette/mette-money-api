import type { Repository } from '../database/repository.ts';
import { ApiError } from '../http/errors.ts';
import { hashToken } from '../tokens.ts';

/**
 * Aceita o convite em nome de quem fez login e devolve o ambiente. Tudo ou nada. Chame com
 * `writeWithoutDevice`: quem aceita ainda pode não ter aparelho aprovado.
 *
 * O repositório só alcança convites enviados ao e-mail confirmado da pessoa. A trava faz o segundo de
 * dois aceites simultâneos esperar o primeiro e então não encontrar convite pendente.
 *
 * O convite ainda é para um ambiente; o card #6 o troca pelo convite para a companhia. Aqui ele cria o
 * vínculo com a companhia (`admin` vira administrador dela) e, para o membro, libera o ambiente.
 */
export async function acceptInvitation(repository: Repository, token: string) {
  const [profile] = await repository.read('profiles', ['authUserId']);
  const [invitation] = await repository.read(
    'workspaceInvitations',
    ['id', 'workspaceId', 'role', 'expiresAt', 'createdBy'],
    { tokenHash: hashToken(token), status: 'pending' },
    { lock: true },
  );
  if (!profile || !invitation || invitation.expiresAt <= new Date()) throw invalidInvitation();

  await repository.update('workspaceInvitations', { status: 'accepted' }, { id: invitation.id });
  const opened = await repository.openFromInvitation(invitation.id);
  if (!opened) throw invalidInvitation();
  const { workspace, company } = opened;
  const userId = profile.authUserId;
  if (!(await invitedByAdmin(company, invitation.createdBy))) throw invalidInvitation();

  const role = invitation.role === 'admin' ? 'company_admin' : 'member';
  const [current] = await company.read('companyMembers', ['role', 'status'], { userId }, { lock: true });
  // Quem já é membro ativo pode receber mais um ambiente, mas convite não troca o papel de ninguém.
  if (current && !(role === 'member' && current.role === 'member' && current.status === 'active')) {
    throw membershipAlreadyExists();
  }

  try {
    if (!current) await company.create('companyMembers', { userId, role });
    if (role === 'member') {
      await workspace.create('workspaceMembers', { userId });
    }
  } catch (error) {
    // Vínculo pausado ou retirado também não volta por convite. O erro desfaz a transação, e o convite
    // continua pendente.
    if (((error as Error).cause as { code?: string } | undefined)?.code === '23505') {
      throw membershipAlreadyExists();
    }
    throw error;
  }
  return invitation.workspaceId;
}

/**
 * O convite só vale enquanto quem convidou for administrador ativo da companhia. É também o que impede o
 * Master de entrar sozinho na companhia de outra pessoa (D36). A trava faz o aceite esperar uma retirada
 * que já começou, em vez de passar antes dela terminar.
 */
async function invitedByAdmin(company: Repository, invitedBy: string | null) {
  if (!invitedBy) return false;
  const admins = await company.read(
    'companyMembers',
    ['userId'],
    { userId: invitedBy, role: 'company_admin', status: 'active' },
    { lock: true },
  );
  return admins.length > 0;
}

/** Um erro só para todos os motivos: não revela se o token existe nem de quem é. */
const invalidInvitation = () =>
  new ApiError(404, 'invalid_invitation', 'Este convite não é válido ou já foi usado.');

const membershipAlreadyExists = () =>
  new ApiError(409, 'membership_already_exists', 'Você já tem vínculo com esta companhia ou ambiente.');
