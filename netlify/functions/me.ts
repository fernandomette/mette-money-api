import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { asUser } from '../../src/database/repository.ts';
import { validate } from '../../src/http/errors.ts';
import { route } from '../../src/http/route.ts';

// Não aceita nenhum parâmetro. Recusar o que sobra deixa claro que mandar um id não muda nada.
const NoParameters = z.strictObject({});

/**
 * GET /api/me: prova que o caminho app -> backend -> banco funciona, devolvendo o perfil
 * de quem fez login. `profile` vem nulo se o cadastro ainda não foi criado ou foi apagado.
 */
export default route('GET', async (req, requestId) => {
  const identity = await identify(req, requestId);
  validate(NoParameters, Object.fromEntries(new URL(req.url).searchParams));

  const [profile] = await asUser(identity, (repository) =>
    repository.read('profiles', ['name', 'status']),
  );
  return { user: { id: identity.userId, profile: profile ?? null } };
});

export const config = { path: '/api/me' };
