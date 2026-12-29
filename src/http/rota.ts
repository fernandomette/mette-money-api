import { randomUUID } from 'node:crypto';
import { versao } from '../versao.ts';
import { ErroDaApi } from './erros.ts';

/**
 * Transforma uma operação em uma função da Netlify: recebe `Request`, devolve `Response` em JSON.
 * Todo erro passa por aqui, para que nenhum detalhe interno saia na resposta. Ele leva a versão no ar,
 * para quem abre a rota no navegador sem login.
 *
 * O `requestId` é sempre sorteado aqui; o que vier no cabeçalho da chamada é ignorado.
 */
export function rota(
  metodo: 'GET' | 'POST',
  operacao: (req: Request, requestId: string) => Promise<object>,
) {
  return async (req: Request): Promise<Response> => {
    const requestId = randomUUID();
    try {
      if (req.method !== metodo) {
        throw new ErroDaApi(405, 'metodo_nao_permitido', 'Método não permitido.');
      }
      return responder(200, await operacao(req, requestId), requestId);
    } catch (erro) {
      const conhecido = erro instanceof ErroDaApi ? erro : erroInterno(erro, requestId);
      return responder(conhecido.status, corpoDoErro(conhecido), requestId);
    }
  };
}

/** O formato de toda resposta de erro, inclusive a de rota que não existe no servidor local. */
export const corpoDoErro = ({ codigo, message }: ErroDaApi) => ({
  erro: { codigo, mensagem: message },
  versao,
});

function responder(status: number, corpo: object, requestId: string) {
  return Response.json(corpo, {
    status,
    headers: { 'cache-control': 'no-store', 'x-request-id': requestId },
  });
}

/**
 * O log leva só o tipo e o código do erro. A mensagem fica de fora porque a do Drizzle inclui o SQL
 * com os valores enviados. O `requestId` liga a resposta ao log.
 */
function erroInterno(erro: unknown, requestId: string) {
  const origem = erro instanceof Error && erro.cause instanceof Error ? erro.cause : erro;
  const tipo = origem instanceof Error ? origem.name : typeof origem;
  const codigo = (origem as { code?: unknown } | null)?.code;
  console.error(JSON.stringify({ requestId, tipo, codigo }));
  return new ErroDaApi(500, 'erro_interno', 'Não foi possível concluir. Tente de novo.');
}
