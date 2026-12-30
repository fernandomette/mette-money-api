import type { Repository, Role } from '../database/repository.ts';
import { ApiError } from '../http/errors.ts';

// Gestão de quem já está na lista da companhia aberta por `inCompany`. Só o administrador da companhia, e
// nunca sobre si mesmo. Ninguém sai da lista: desativar tira o acesso, e habilitar o devolve sem convite.

/** Quem vira membro fica só com os ambientes escolhidos na hora da troca. */
export type NewRole = { role: 'company_admin' } | { role: 'member'; workspaceIds: string[] };

/** Habilita ou desativa a pessoa nesta companhia. O tipo e os ambientes dela não mudam. */
export async function changeCompanyMemberStatus(
  repository: Repository,
  userId: string,
  status: 'active' | 'inactive',
) {
  const member = await lockCompanyMember(repository, userId);
  if (status === 'active') {
    // A situação da conta só muda pelo Super Admin Master, e ela já bloqueia todo acesso.
    const person = (await repository.people()).find((found) => found.userId === member.userId);
    if (person?.accountStatus !== 'active') {
      throw new ApiError(
        403,
        'person_deactivated_by_master',
        'Esta pessoa foi desativada pela administração do sistema.',
      );
    }
  }
  if (member.status === status) return;
  await repository.update('companyMembers', { status }, { userId: member.userId });
}

/** Troca entre administrador da companhia e membro. A situação da pessoa não muda. */
export async function changeCompanyMemberRole(repository: Repository, userId: string, newRole: NewRole) {
  const member = await lockCompanyMember(repository, userId);
  if (newRole.role === 'member') {
    await replaceWorkspaces(repository, member.userId, newRole.workspaceIds);
  }
  if (member.role === newRole.role) return;
  await repository.update('companyMembers', { role: newRole.role }, { userId: member.userId });
}

/** Habilita para o membro os ambientes escolhidos e desabilita os outros. A lista pode ser vazia. */
export async function setMemberWorkspaces(repository: Repository, userId: string, workspaceIds: string[]) {
  const member = await lockCompanyMember(repository, userId);
  if (member.role === 'company_admin') {
    throw new ApiError(
      409,
      'person_uses_all_workspaces',
      'O administrador da companhia já usa todos os ambientes.',
    );
  }
  await replaceWorkspaces(repository, member.userId, workspaceIds);
}

interface CompanyMember {
  userId: string;
  role: Role;
  status: 'active' | 'inactive';
}

/**
 * Trava o vínculo de quem pede e o da pessoa até o fim da transação. Sempre na ordem do id, para que dois
 * pedidos cruzados não fiquem um esperando o outro. Depois da espera, confere de novo quem pede: outro
 * administrador da companhia pode ter tirado o acesso dele nesse meio-tempo.
 */
async function lockCompanyMember(repository: Repository, userId: string): Promise<CompanyMember> {
  repository.requireRole('company_admin');
  const requesterId = repository.userId as string;
  const targetId = userId.toLowerCase();
  if (targetId === requesterId) {
    throw new ApiError(409, 'own_membership', 'Você não pode mudar o seu próprio acesso.');
  }

  const locked = new Map<string, CompanyMember>();
  for (const id of [requesterId, targetId].sort()) {
    const [found] = await repository.read(
      'companyMembers',
      ['userId', 'role', 'status'],
      { userId: id },
      { lock: true },
    );
    if (found) locked.set(id, found);
  }

  const requester = locked.get(requesterId);
  if (requester?.role !== 'company_admin' || requester.status !== 'active') {
    throw new ApiError(403, 'forbidden', 'Você não tem permissão para fazer isso.');
  }
  const member = locked.get(targetId);
  if (!member) throw new ApiError(404, 'person_not_found', 'Pessoa não encontrada.');
  return member;
}

/**
 * Deixa a pessoa só com estes ambientes. O vínculo que já existe é reaproveitado. Ambiente inativo também
 * vale: o acesso só começa quando ele voltar.
 */
async function replaceWorkspaces(repository: Repository, userId: string, workspaceIds: string[]) {
  const chosen = new Set(workspaceIds);
  const companyWorkspaces = await repository.read('workspaces', ['id']);
  const known = new Set(companyWorkspaces.map(({ id }) => id));
  if (![...chosen].every((id) => known.has(id))) {
    throw new ApiError(404, 'workspace_not_found', 'Ambiente não encontrado.');
  }

  // Só abre o ambiente em que algo muda.
  const links = await repository.workspaceLinks(userId);
  const current = new Map(links.map(({ workspaceId, status }) => [workspaceId, status]));
  for (const { id } of companyWorkspaces) {
    const status = chosen.has(id) ? 'active' : 'inactive';
    if ((current.get(id) ?? 'inactive') === status) continue;
    const workspace = await repository.openWorkspace(id);
    if (current.has(id)) {
      await workspace.update('workspaceMembers', { status }, { userId });
    } else {
      await workspace.create('workspaceMembers', { userId });
    }
  }
}
