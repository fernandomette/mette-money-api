import pacote from '../../package.json' with { type: 'json' };
import { rota } from '../../src/http/rota.ts';

/**
 * GET / e GET /api: diz que o backend está no ar e em qual versão, sem login. Não consulta o banco nem
 * mostra endereço, configuração ou dado de alguém, porque qualquer pessoa pode abrir.
 *
 * `commit` vem de COMMIT_REF e fica nulo se a hospedagem não informar.
 */
export default rota('GET', async () => ({
  nome: 'Mette Money API',
  situacao: 'no ar',
  versao: pacote.version,
  commit: process.env.COMMIT_REF?.slice(0, 7) ?? null,
}));

export const config = { path: ['/', '/api'] };
