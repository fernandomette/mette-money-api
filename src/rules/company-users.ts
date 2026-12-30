import type { Repository } from '../database/repository.ts';

/**
 * Lista de usuários da companhia aberta por `inCompany`. Os convites vêm separados das pessoas, só o mais
 * recente de cada e-mail e só de quem ainda não está na lista. Vencido é o pendente com o prazo no passado.
 * `workspaces` são todos os ambientes da companhia, inclusive os inativos: as opções para liberar ao membro.
 */
export async function listCompanyUsers(repository: Repository) {
  const people = await repository.people();
  const workspaces = await repository.read('workspaces', ['id', 'name', 'status']);
  const invitations = await repository.read('companyInvitations', [
    'id',
    'email',
    'role',
    'workspaceIds',
    'status',
    'expiresAt',
    'createdAt',
  ]);

  const seen = new Set(people.map(({ email }) => email));
  const latest = invitations
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .filter(({ email, status }) => {
      if (status === 'accepted' || seen.has(email)) return false;
      seen.add(email);
      return true;
    });
  return {
    people,
    workspaces: workspaces.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    invitations: latest.map(({ id, email, role, workspaceIds, status, expiresAt }) => ({
      id,
      email,
      role,
      workspaceIds,
      status: status === 'pending' && expiresAt <= new Date() ? 'expired' : status,
      expiresAt,
    })),
  };
}
