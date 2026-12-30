import type { Repository } from '../database/repository.ts';
import { ApiError } from '../http/errors.ts';

// Ambientes da companhia aberta por `inCompany`.

interface NewWorkspace {
  name: string;
  baseCurrency?: 'BRL' | 'USD' | 'EUR';
  timezone?: string;
}

/** Devolve o id do ambiente novo. A companhia vem do que está aberto. */
export async function createWorkspace(repository: Repository, newWorkspace: NewWorkspace) {
  repository.requireRole('company_admin');
  const { id } = await repository.create('workspaces', newWorkspace);
  if (!id) throw new Error('workspaces: o ambiente foi criado sem devolver o id.');
  return id;
}

/**
 * O administrador ativa e desativa só o ambiente que criou. O que outra pessoa desativou, ou não se sabe
 * quem, veio do Super Admin Master, e só volta por ele: o painel dele grava o próprio id em
 * `deactivatedBy`, mesmo se o ambiente já estava inativo.
 */
export async function changeWorkspaceStatus(
  repository: Repository,
  workspaceId: string,
  status: 'active' | 'inactive',
) {
  repository.requireRole('company_admin');
  const [workspace] = await repository.read(
    'workspaces',
    ['status', 'createdBy', 'deactivatedBy'],
    { id: workspaceId },
    { lock: true },
  );
  if (!workspace) throw new ApiError(404, 'workspace_not_found', 'Ambiente não encontrado.');
  if (workspace.createdBy !== repository.userId) {
    throw new ApiError(403, 'not_workspace_creator', 'Só quem criou o ambiente pode fazer isso.');
  }
  // Também não deixa trocar a origem desativando de novo.
  if (workspace.status === 'inactive' && workspace.deactivatedBy !== repository.userId) {
    throw new ApiError(
      403,
      'workspace_deactivated_by_master',
      'Este ambiente foi desativado pela administração do sistema.',
    );
  }
  if (workspace.status === status) return;
  const deactivatedBy = status === 'inactive' ? repository.userId : null;
  await repository.update('workspaces', { status, deactivatedBy }, { id: workspaceId });
}
