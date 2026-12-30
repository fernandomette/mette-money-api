import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { sendInvitationEmail } from '../../src/email.ts';
import { Email, readBody } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { inviteToCompany } from '../../src/rules/invitations.ts';

const Body = z.strictObject({
  companyId: z.uuid(),
  email: Email,
  role: z.enum(['company_admin', 'member']),
  workspaceIds: z.array(z.uuid().toLowerCase()).max(100).default([]),
});

/** POST /api/invitations: o administrador convida para a companhia dele. O link vai só por e-mail. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, ...invitation } = await readBody(req, Body);
  const id = await inCompany(identity, companyId, (repository) =>
    inviteToCompany(repository, invitation, sendInvitationEmail),
  );
  return { id };
});

export const config = { path: '/api/invitations' };
