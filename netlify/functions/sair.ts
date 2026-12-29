import { encerrarLogin, identificar } from '../../src/autenticacao.ts';
import { comoUsuario } from '../../src/banco/repositorio.ts';
import { rota } from '../../src/http/rota.ts';
import { encerrarSessao } from '../../src/regras/sessoes.ts';

/**
 * POST /api/sair: encerra este login e a liberação dele no aparelho. Os outros logins da pessoa
 * continuam. Se o serviço de login falhar depois da primeira parte, chamar de novo termina o serviço.
 */
export default rota('POST', async (req, requestId) => {
  const identidade = await identificar(req, requestId);
  await comoUsuario(
    identidade,
    (repositorio) => encerrarSessao(repositorio, identidade.sessaoId),
    { gravarSemAparelho: true, aceitarContaInativa: true },
  );
  await encerrarLogin(req);
  return {};
});

export const config = { path: '/api/sair' };
