import { z } from 'zod';
import { asUser, guestOfInvitation } from '../../src/database/repository.ts';
import { readBody, Token } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { invalidInvitation, openInvitation } from '../../src/rules/invitations.ts';
import { hashToken } from '../../src/tokens.ts';

const Body = z.strictObject({ token: Token });

/**
 * POST /api/invitations/lookup: o que a tela do convite mostra, sem login. É POST para o token não ir no
 * endereço. Convite de membro sem nenhum ambiente ativo é revogado nesta hora.
 */
export default route('POST', async (req, requestId) => {
  const { token } = await readBody(req, Body);
  const guest = await guestOfInvitation(hashToken(token), requestId);
  const invitation =
    guest && (await asUser(guest, (r) => openInvitation(r, token), { writeWithoutDevice: true }));
  if (!invitation) throw invalidInvitation();
  return { invitation };
});

export const config = { path: '/api/invitations/lookup' };
