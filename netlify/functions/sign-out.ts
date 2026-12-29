import { endLogin, identify } from '../../src/authentication.ts';
import { asUser } from '../../src/database/repository.ts';
import { route } from '../../src/http/route.ts';
import { endSession } from '../../src/rules/sessions.ts';

/**
 * POST /api/sign-out: encerra este login e a liberação dele no aparelho. Os outros logins da pessoa
 * continuam. Se o serviço de login falhar depois da primeira parte, chamar de novo termina o serviço.
 */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  await asUser(
    identity,
    (repository) => endSession(repository, identity.sessionId),
    { writeWithoutDevice: true, allowInactiveAccount: true },
  );
  await endLogin(req);
  return {};
});

export const config = { path: '/api/sign-out' };
