// Servidor de desenvolvimento: `npm run dev`. Faz o papel da Netlify nesta máquina, sem conta nem
// login: cada arquivo de netlify/functions vira uma rota, no endereço do `config.path` dele.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { ApiError } from '../src/http/errors.ts';
import { errorBody } from '../src/http/route.ts';
import { findEnvFile } from './env-file.ts';

type Handler = (req: Request) => Promise<Response>;

const FUNCTIONS_DIR = new URL('../netlify/functions/', import.meta.url);

export async function createLocalServer() {
  const routes = new Map<string, Handler>();
  for (const file of readdirSync(FUNCTIONS_DIR).filter((name) => name.endsWith('.ts'))) {
    const module = await import(new URL(file, FUNCTIONS_DIR).href);
    for (const path of [module.config.path].flat()) routes.set(path, module.default);
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const handler = routes.get(url.pathname);
      const response = handler
        ? await handler(
            new Request(url, {
              method: req.method,
              headers: Object.entries(req.headersDistinct).flatMap(([name, values = []]) =>
                values.map((value): [string, string] => [name, value]),
              ),
              body: req.method === 'GET' || req.method === 'HEAD' ? null : Readable.toWeb(req),
              duplex: 'half',
            }),
          )
        : Response.json(
            errorBody(new ApiError(404, 'route_not_found', 'Rota não encontrada.')),
            { status: 404 },
          );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      // Endereço ou cabeçalho que nem chega a formar uma chamada válida.
      res.writeHead(400).end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = 8888;
  const envFile = findEnvFile();
  if (!existsSync(envFile)) throw new Error(`Falta o arquivo ${envFile}. Rode \`npm run db:backend\`.`);
  process.loadEnvFile(envFile);
  // Mostrado em `/`: ajuda a saber qual versão do código está ligada. Sem Git ou fora de um repositório,
  // `spawnSync` não lança erro: o commit só fica vazio, e o servidor liga do mesmo jeito.
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (git.status === 0) process.env.COMMIT_REF ??= git.stdout.trim();
  const server = await createLocalServer();
  // Só nesta máquina: 127.0.0.1 não é alcançável pela rede.
  server.listen(port, '127.0.0.1', () => {
    console.log(`Backend local em http://127.0.0.1:${port}`);
  });
}
