import type { Repository } from '../database/repository.ts';
import { ApiError } from '../http/errors.ts';

// Pausar e retirar pessoas. O mesmo vale nos dois casos, conforme o que estiver aberto:
//
// * companhia (`inCompany`): a pessoa perde todos os ambientes dela. Serve para administrador e membro.
// * ambiente (`inWorkspace`): o membro perde só aquele ambiente.
//
// Papel e pessoa do vínculo não mudam por aqui.

type MembershipTable = 'companyMembers' | 'workspaceMembers';

export async function changePersonStatus(
  repository: Repository,
  membership: MembershipTable,
  userId: string,
  status: 'active' | 'inactive',
) {
  await requireManageablePerson(repository, membership, userId);
  await repository.update(membership, { status }, { userId });
}

export async function removePerson(repository: Repository, membership: MembershipTable, userId: string) {
  await requireManageablePerson(repository, membership, userId);
  await repository.delete(membership, { userId });
}

async function requireManageablePerson(repository: Repository, membership: MembershipTable, userId: string) {
  repository.requireRole('company_admin');
  const [person] = await repository.read(membership, ['userId'], { userId }, { lock: true });
  if (!person) throw new ApiError(404, 'person_not_found', 'Pessoa não encontrada.');
  // Compara o id que veio do banco: o do pedido pode chegar em maiúsculas.
  if (person.userId === repository.userId) {
    throw new ApiError(409, 'own_membership', 'Você não pode pausar nem retirar a si mesmo.');
  }
}
