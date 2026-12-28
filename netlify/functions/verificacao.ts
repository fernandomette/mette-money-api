import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { identificar } from '../../src/autenticacao.ts';
import { comoUsuario } from '../../src/banco/como-usuario.ts';
import { profiles } from '../../src/banco/tabelas.ts';
import { validar } from '../../src/http/erros.ts';
import { rota } from '../../src/http/rota.ts';

// Não aceita nenhum parâmetro. Recusar o que sobra deixa claro que mandar um id não muda nada.
const SemParametros = z.strictObject({});

/**
 * GET /api/verificacao: prova que o caminho app -> backend -> banco funciona, devolvendo o perfil
 * de quem fez login. `perfil` vem nulo se o cadastro ainda não foi criado ou foi apagado.
 */
export default rota('GET', async (req, requestId) => {
  const identidade = await identificar(req, requestId);
  validar(SemParametros, Object.fromEntries(new URL(req.url).searchParams));

  const [perfil] = await comoUsuario(identidade, (tx) =>
    tx
      .select({ nome: profiles.nome, status: profiles.status })
      .from(profiles)
      .where(eq(profiles.authUserId, identidade.usuarioId)),
  );
  return { usuario: { id: identidade.usuarioId, perfil: perfil ?? null } };
});

export const config = { path: '/api/verificacao' };
