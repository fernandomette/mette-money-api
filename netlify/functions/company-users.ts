import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { validate } from '../../src/http/errors.ts';
import { route } from '../../src/http/route.ts';
import { listCompanyUsers } from '../../src/rules/company-users.ts';

const Parameters = z.strictObject({ companyId: z.uuid() });

/** GET /api/company-users?companyId=: as pessoas e os ambientes da companhia e, separados, os convites sem aceite. */
export default route('GET', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId } = validate(Parameters, Object.fromEntries(new URL(req.url).searchParams));
  return inCompany(identity, companyId, listCompanyUsers);
});

export const config = { path: '/api/company-users' };
