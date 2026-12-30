import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { readBody, WorkspaceIds } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { changeCompanyMemberRole } from '../../src/rules/members.ts';

const target = { companyId: z.uuid(), userId: z.uuid() };
const Body = z.discriminatedUnion('role', [
  z.strictObject({ ...target, role: z.literal('company_admin') }),
  // Obrigatória, mesmo vazia: são os únicos ambientes com que a pessoa fica.
  z.strictObject({ ...target, role: z.literal('member'), workspaceIds: WorkspaceIds }),
]);

/** POST /api/company-users/role: o administrador da companhia troca o tipo de uma pessoa da lista. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, userId, ...newRole } = await readBody(req, Body);
  await inCompany(identity, companyId, (repository) => changeCompanyMemberRole(repository, userId, newRole));
  return {};
});

export const config = { path: '/api/company-users/role' };
