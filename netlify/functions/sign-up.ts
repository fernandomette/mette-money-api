import { z } from 'zod';
import { createLogin } from '../../src/authentication.ts';
import { asUser, guestOfInvitation } from '../../src/database/repository.ts';
import { Name, NewPassword, readBody, Token } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { acceptInvitation, invalidInvitation, openInvitation } from '../../src/rules/invitations.ts';
import { hashToken } from '../../src/tokens.ts';

const Body = z.strictObject({ token: Token, name: Name, password: NewPassword });

/**
 * POST /api/sign-up: cria a conta de quem recebeu convite e aceita o convite. O e-mail vem do convite,
 * nunca do pedido. Depois, o app faz o login com a senha criada.
 *
 * O login fica no Supabase Auth, fora da nossa transação. Se o aceite falhar depois de criá-lo, sobra um
 * login sem perfil, que não acessa nada: a pessoa entra com a senha e aceita em /api/invitations/accept.
 */
export default route('POST', async (req, requestId) => {
  const { token, name, password } = await readBody(req, Body);
  const guest = await guestOfInvitation(hashToken(token), requestId);
  const options = { writeWithoutDevice: true };
  const invitation = guest && (await asUser(guest, (r) => openInvitation(r, token), options));
  if (!invitation) throw invalidInvitation();

  const userId = await createLogin(guest.confirmedEmail, password);
  const companyId = await asUser(
    { ...guest, userId },
    (repository) => acceptInvitation(repository, { token, name }),
    options,
  );
  return { companyId };
});

export const config = { path: '/api/sign-up' };
