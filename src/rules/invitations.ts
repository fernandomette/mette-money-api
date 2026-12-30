import type { Repository, Role } from '../database/repository.ts';
import type { InvitationEmail } from '../email.ts';
import { ApiError } from '../http/errors.ts';
import { generateToken, hashToken } from '../tokens.ts';

// Convites. São dois tipos, com o mesmo link e o mesmo aceite:
//
// * de um administrador, para quem ainda não está na lista da companhia (`companyInvitations`);
// * do Super Admin Master, para criar uma companhia (`companyCreationGrants`).
//
// Quem já está na lista não recebe convite: o administrador muda o acesso no cadastro da pessoa.

/** Envia o e-mail. Entra como parâmetro para os testes simularem uma falha. */
type SendEmail = (email: InvitationEmail) => Promise<void>;

interface NewInvitation {
  email: string;
  role: Role;
  /** Obrigatório para membro e vazio para administrador, que usa todos. */
  workspaceIds: string[];
}

// ---------------------------------------------------------------------------
// Enviar e cancelar
// ---------------------------------------------------------------------------

/**
 * Convida para a companhia aberta por `inCompany`. O convite novo cancela o pendente do mesmo e-mail, só
 * nesta companhia. O e-mail sai antes do fim da transação: se falhar, nada fica gravado e o convite
 * anterior continua valendo.
 */
export async function inviteToCompany(
  repository: Repository,
  { email, role, workspaceIds }: NewInvitation,
  send: SendEmail,
) {
  repository.requireRole('company_admin');
  const chosen = [...new Set(workspaceIds)];
  if ((role === 'member') !== chosen.length > 0) {
    throw new ApiError(
      422,
      'invalid_workspaces',
      'Escolha ao menos um ambiente para o membro. Administrador já usa todos.',
    );
  }
  const workspaces = await repository.read('workspaces', ['id', 'status']);
  const active = new Set(workspaces.filter(({ status }) => status === 'active').map(({ id }) => id));
  if (!chosen.every((id) => active.has(id))) {
    throw new ApiError(404, 'workspace_not_found', 'Ambiente não encontrado.');
  }

  // Antes de olhar a lista: espera um aceite em andamento deste e-mail terminar.
  await repository.update('companyInvitations', { status: 'revoked' }, { email, status: 'pending' });
  const people = await repository.people();
  if (people.some((person) => person.email === email)) {
    throw new ApiError(
      409,
      'person_already_listed',
      'Esta pessoa já está na lista de usuários da companhia. Mude o acesso no cadastro dela.',
    );
  }

  const token = generateToken();
  const { id } = await onlyOnePending(() =>
    repository.create('companyInvitations', {
      email,
      role,
      workspaceIds: chosen,
      tokenHash: hashToken(token),
    }),
  );
  const [company] = await repository.read('companies', ['name']);
  await send({ to: email, token, companyName: company.name, type: 'join_company' });
  return id as string;
}

/** Cancela um convite pendente da companhia aberta por `inCompany`. O link para de funcionar na hora. */
export async function revokeInvitation(repository: Repository, invitationId: string) {
  repository.requireRole('company_admin');
  const revoked = await repository.update(
    'companyInvitations',
    { status: 'revoked' },
    { id: invitationId, status: 'pending' },
  );
  if (!revoked) {
    throw new ApiError(404, 'invitation_not_found', 'Não há convite pendente para cancelar.');
  }
}

/**
 * Convida para criar uma companhia, com o nome dado pelo Super Admin Master. Use com `asMaster`. Só cancela
 * o convite pendente do mesmo e-mail com o mesmo nome: cada companhia tem o próprio convite.
 */
export async function inviteToCreateCompany(
  repository: Repository,
  { email, companyName }: { email: string; companyName: string },
  send: SendEmail,
) {
  await repository.update(
    'companyCreationGrants',
    { status: 'revoked' },
    { email, companyName, status: 'pending' },
  );
  const token = generateToken();
  const { id } = await onlyOnePending(() =>
    repository.create('companyCreationGrants', { email, companyName, tokenHash: hashToken(token) }),
  );
  await send({ to: email, token, companyName, type: 'create_company' });
  return id as string;
}

// ---------------------------------------------------------------------------
// Abrir e aceitar
// ---------------------------------------------------------------------------

/**
 * O que a tela mostra ao abrir o link, com ou sem login. `undefined` se o convite não vale.
 *
 * Convite de membro sem nenhum ambiente ativo é revogado aqui. Por isso não lança erro: o erro desfaria a
 * transação, e a revogação junto.
 */
export async function openInvitation(repository: Repository, token: string) {
  const found = await findInvitation(repository, token);
  if (!found) return undefined;
  const hasAccount = await repository.inviteeHasAccount();
  if (found.type === 'create_company') {
    const { email, companyName, expiresAt } = found.grant;
    return { type: found.type, email, companyName, expiresAt, hasAccount };
  }

  const { invitation, company, workspaces } = found;
  const active = workspaces.filter(({ status }) => status === 'active');
  if (invitation.role === 'member' && active.length === 0) {
    await repository.update('companyInvitations', { status: 'revoked' }, { id: invitation.id });
    return undefined;
  }
  const [{ name }] = await company.read('companies', ['name']);
  return {
    type: found.type,
    email: invitation.email,
    companyName: name,
    role: invitation.role,
    workspaces: active.map((workspace) => workspace.name),
    expiresAt: invitation.expiresAt,
    hasAccount,
  };
}

/**
 * Aceita o convite em nome de quem fez login e devolve a companhia. Tudo ou nada. Chame com
 * `writeWithoutDevice`: quem aceita ainda pode não ter aparelho aprovado.
 *
 * `name` só é usado por quem ainda não tem perfil: quem está se cadastrando, ou quem criou o login mas não
 * chegou ao fim do cadastro.
 */
export async function acceptInvitation(
  repository: Repository,
  { token, name }: { token: string; name?: string },
) {
  const found = await findInvitation(repository, token);
  if (!found) throw invalidInvitation();
  const userId = await requireProfile(repository, name);

  if (found.type === 'create_company') {
    const { id, company } = await repository.createCompanyFromGrant(found.grant.id);
    await company.create('companyMembers', { userId, role: 'company_admin' });
    await repository.update('companyCreationGrants', { status: 'accepted' }, { id: found.grant.id });
    return id;
  }

  const { invitation, company, workspaces } = found;
  if (invitation.role === 'member' && !workspaces.some(({ status }) => status === 'active')) {
    throw invalidInvitation();
  }
  await repository.update('companyInvitations', { status: 'accepted' }, { id: invitation.id });
  try {
    await company.create('companyMembers', { userId, role: invitation.role });
  } catch (error) {
    // Já está na lista, ativa ou não. O convite não muda o papel nem devolve o acesso: isso é do
    // administrador. O erro desfaz a transação, e o convite continua pendente.
    if (isRepeated(error)) {
      throw new ApiError(409, 'membership_already_exists', 'Você já está na lista desta companhia.');
    }
    throw error;
  }
  // Inclui o ambiente desativado depois do convite: fica liberado para quando voltar.
  for (const { id } of workspaces) {
    const workspace = await company.openWorkspace(id);
    await workspace.create('workspaceMembers', { userId });
  }
  return invitation.companyId;
}

/**
 * O convite deste token, se ainda valer para esta pessoa. O repositório só alcança convites do e-mail
 * confirmado dela. A trava faz o segundo de dois aceites simultâneos esperar o primeiro e então não
 * encontrar convite pendente.
 */
async function findInvitation(repository: Repository, token: string) {
  const pending = { tokenHash: hashToken(token), status: 'pending' } as const;
  const [invitation] = await repository.read(
    'companyInvitations',
    ['id', 'companyId', 'email', 'role', 'workspaceIds', 'expiresAt', 'createdBy'],
    pending,
    { lock: true },
  );
  if (invitation) {
    const company = await repository.openFromInvitation(invitation.id);
    if (!company || isExpired(invitation)) return undefined;
    if (!(await invitedByAdmin(company, invitation.createdBy))) return undefined;
    const workspaces = (await company.read('workspaces', ['id', 'name', 'status'])).filter(({ id }) =>
      invitation.workspaceIds.includes(id),
    );
    return { type: 'join_company' as const, invitation, company, workspaces };
  }

  const [grant] = await repository.read(
    'companyCreationGrants',
    ['id', 'email', 'companyName', 'expiresAt', 'createdBy'],
    pending,
    { lock: true },
  );
  if (!grant || isExpired(grant)) return undefined;
  if (!grant.createdBy || !(await repository.isMaster(grant.createdBy))) return undefined;
  return { type: 'create_company' as const, grant };
}

const isExpired = ({ expiresAt }: { expiresAt: Date }) => expiresAt <= new Date();

/**
 * O convite só vale enquanto quem convidou for administrador ativo da companhia. É também o que impede o
 * Super Admin Master de entrar sozinho na companhia de outra pessoa (D36). A trava faz o aceite esperar uma
 * retirada que já começou, em vez de passar antes dela terminar.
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

/** O id de quem aceita, criando o perfil se for o primeiro acesso. */
async function requireProfile(repository: Repository, name?: string) {
  const [profile] = await repository.read('profiles', ['authUserId']);
  if (profile) return profile.authUserId;
  if (!name) throw new ApiError(422, 'name_required', 'Informe o seu nome.');
  try {
    await repository.createProfile(name);
  } catch (error) {
    // O perfil existe, mas foi apagado: não volta por convite.
    if (isRepeated(error)) throw invalidInvitation();
    throw error;
  }
  return repository.userId as string;
}

/** Dois convites ao mesmo tempo para o mesmo e-mail: o segundo é recusado, em vez de valerem os dois. */
async function onlyOnePending<T>(create: () => Promise<T>) {
  try {
    return await create();
  } catch (error) {
    if (isRepeated(error)) {
      throw new ApiError(409, 'invitation_in_progress', 'Outro convite para este e-mail acabou de ser enviado.');
    }
    throw error;
  }
}

/** O banco recusou por já existir uma linha igual (índice único). */
const isRepeated = (error: unknown) =>
  ((error as Error).cause as { code?: string } | undefined)?.code === '23505';

/** Um erro só para todos os motivos: não revela se o token existe nem de quem é. */
export const invalidInvitation = () =>
  new ApiError(404, 'invalid_invitation', 'Este convite não é válido ou já foi usado.');
