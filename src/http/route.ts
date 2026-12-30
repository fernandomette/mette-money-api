import { randomUUID } from 'node:crypto';
import { version } from '../version.ts';
import { ApiError } from './errors.ts';

/**
 * Transforma uma operação em uma função da Netlify: recebe `Request`, devolve `Response` em JSON.
 * Todo erro passa por aqui, para que nenhum detalhe interno saia na resposta. Ele leva a versão no ar,
 * para quem abre a rota no navegador sem login.
 *
 * O `requestId` é sempre sorteado aqui; o que vier no cabeçalho da chamada é ignorado.
 */
export function route(
  method: 'GET' | 'POST',
  operation: (req: Request, requestId: string) => Promise<object>,
) {
  return async (req: Request): Promise<Response> => {
    const requestId = randomUUID();
    try {
      if (req.method !== method) {
        throw new ApiError(405, 'method_not_allowed', 'Método não permitido.');
      }
      return respond(200, await operation(req, requestId), requestId);
    } catch (error) {
      const known = error instanceof ApiError ? error : internalError(error, requestId);
      return respond(known.status, errorBody(known), requestId);
    }
  };
}

/** O formato de toda resposta de erro, inclusive a de rota que não existe no servidor local. */
export const errorBody = ({ code, message }: ApiError) => ({
  error: { code, message },
  version,
});

function respond(status: number, body: object, requestId: string) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'x-request-id': requestId },
  });
}

/**
 * O log leva só o tipo e o código do erro. A mensagem fica de fora porque a do Drizzle inclui o SQL
 * com os valores enviados. O `requestId` liga a resposta ao log.
 */
function internalError(error: unknown, requestId: string) {
  const source = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const type = source instanceof Error ? source.name : typeof source;
  const code = (source as { code?: unknown } | null)?.code;
  console.error(JSON.stringify({ requestId, type, code }));
  return new ApiError(500, 'internal_error', 'Não foi possível concluir. Tente de novo.');
}
