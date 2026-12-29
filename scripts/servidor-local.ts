// Servidor de desenvolvimento: `npm run dev`. Faz o papel da Netlify nesta máquina, sem conta nem
// login: cada arquivo de netlify/functions vira uma rota, no endereço do `config.path` dele.

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import pacote from '../package.json' with { type: 'json' };

type Funcao = (req: Request) => Promise<Response>;

const PASTA = new URL('../netlify/functions/', import.meta.url);

export async function criarServidor() {
  const rotas = new Map<string, Funcao>();
  for (const arquivo of readdirSync(PASTA).filter((nome) => nome.endsWith('.ts'))) {
    const modulo = await import(new URL(arquivo, PASTA).href);
    for (const caminho of [modulo.config.path].flat()) rotas.set(caminho, modulo.default);
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const funcao = rotas.get(url.pathname);
      const resposta = funcao
        ? await funcao(
            new Request(url, {
              method: req.method,
              headers: Object.entries(req.headersDistinct).flatMap(([nome, valores = []]) =>
                valores.map((valor): [string, string] => [nome, valor]),
              ),
              body: req.method === 'GET' || req.method === 'HEAD' ? null : Readable.toWeb(req),
              duplex: 'half',
            }),
          )
        : Response.json(
            {
              erro: { codigo: 'rota_nao_encontrada', mensagem: 'Rota não encontrada.' },
              versao: pacote.version,
            },
            { status: 404 },
          );
      res.writeHead(resposta.status, Object.fromEntries(resposta.headers));
      res.end(Buffer.from(await resposta.arrayBuffer()));
    } catch {
      // Endereço ou cabeçalho que nem chega a formar uma chamada válida.
      res.writeHead(400).end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const porta = 8888;
  // Mostrado em `/`: ajuda a saber qual versão do código está ligada. Sem Git ou fora de um repositório,
  // `spawnSync` não lança erro: o commit só fica vazio, e o servidor liga do mesmo jeito.
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (git.status === 0) process.env.COMMIT_REF ??= git.stdout.trim();
  const servidor = await criarServidor();
  // Só nesta máquina: 127.0.0.1 não é alcançável pela rede.
  servidor.listen(porta, '127.0.0.1', () => {
    console.log(`Backend local em http://127.0.0.1:${porta}`);
  });
}
