import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { readBody } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { revokeInvitation } from '../../src/rules/invitations.ts';

const Body = z.strictObject({ companyId: z.uuid(), invitationId: z.uuid() });

/** POST /api/invitations/revoke: o administrador cancela um convite pendente da companhia dele. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, invitationId } = await readBody(req, Body);
  await inCompany(identity, companyId, (repository) => revokeInvitation(repository, invitationId));
  return {};
});

export const config = { path: '/api/invitations/revoke' };
