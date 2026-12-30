import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { readBody, WorkspaceIds } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { setMemberWorkspaces } from '../../src/rules/members.ts';

const Body = z.strictObject({ companyId: z.uuid(), userId: z.uuid(), workspaceIds: WorkspaceIds });

/** POST /api/company-users/workspaces: habilita para o membro os ambientes da lista e desabilita os outros. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, userId, workspaceIds } = await readBody(req, Body);
  await inCompany(identity, companyId, (repository) => setMemberWorkspaces(repository, userId, workspaceIds));
  return {};
});

export const config = { path: '/api/company-users/workspaces' };
