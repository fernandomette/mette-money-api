import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { asUser } from '../../src/database/repository.ts';
import { Name, readBody, Token } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { acceptInvitation } from '../../src/rules/invitations.ts';

const Body = z.strictObject({ token: Token, name: Name.optional() });

/**
 * POST /api/invitations/accept: aceita o convite de quem já tem conta. `name` só é pedido a quem criou o
 * login mas não terminou o cadastro (`name_required`).
 */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const body = await readBody(req, Body);
  const companyId = await asUser(identity, (repository) => acceptInvitation(repository, body), {
    writeWithoutDevice: true,
  });
  return { companyId };
});

export const config = { path: '/api/invitations/accept' };
