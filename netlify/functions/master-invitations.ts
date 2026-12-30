import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { asMaster } from '../../src/database/repository.ts';
import { sendInvitationEmail } from '../../src/email.ts';
import { Email, Name, readBody } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { inviteToCreateCompany } from '../../src/rules/invitations.ts';

const Body = z.strictObject({ email: Email, companyName: Name });

/** POST /api/master/invitations: o Super Admin Master convida alguém para criar uma companhia. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const invitation = await readBody(req, Body);
  const id = await asMaster(identity, (repository) =>
    inviteToCreateCompany(repository, invitation, sendInvitationEmail),
  );
  return { id };
});

export const config = { path: '/api/master/invitations' };
