import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { readBody } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { changeCompanyMemberStatus } from '../../src/rules/members.ts';

const Body = z.strictObject({
  companyId: z.uuid(),
  userId: z.uuid(),
  status: z.enum(['active', 'inactive']),
});

/** POST /api/company-users/status: o administrador da companhia habilita ou desativa uma pessoa da lista. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, userId, status } = await readBody(req, Body);
  await inCompany(identity, companyId, (repository) => changeCompanyMemberStatus(repository, userId, status));
  return {};
});

export const config = { path: '/api/company-users/status' };
