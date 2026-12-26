import { execFileSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    apiUrl: string;
    chavePublica: string;
    chaveSecreta: string;
    bancoUrl: string;
  }
}

const HOSTS_LOCAIS = ['127.0.0.1', 'localhost'];

// Roda uma vez, antes de todos os testes de integração. Pergunta ao próprio Supabase local o
// endereço e as chaves, para não depender de `.env` nem guardar chave no repositório.
export default function preparar(project: TestProject) {
  const status = lerStatus();
  const apiUrl = exigir(status, 'API_URL');
  const bancoUrl = exigir(status, 'DB_URL');

  // Os testes criam e apagam usuários: nunca podem apontar para um banco remoto.
  if (![apiUrl, bancoUrl].every((url) => HOSTS_LOCAIS.includes(new URL(url).hostname))) {
    throw new Error('Os testes de integração só rodam contra o Supabase local (127.0.0.1).');
  }

  project.provide('apiUrl', apiUrl);
  project.provide('chavePublica', exigir(status, 'PUBLISHABLE_KEY'));
  project.provide('chaveSecreta', exigir(status, 'SECRET_KEY'));
  project.provide('bancoUrl', bancoUrl);
}

function lerStatus(): Record<string, string> {
  try {
    const saida = execFileSync(
      process.execPath,
      ['node_modules/supabase/dist/supabase.js', 'status', '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(saida);
  } catch (causa) {
    // Falha de propósito, em vez de pular os testes.
    throw new Error('Supabase local não respondeu. Ligue o Docker e rode `npm run db:start`.', {
      cause: causa,
    });
  }
}

function exigir(status: Record<string, string>, nome: string): string {
  const valor = status[nome];
  if (!valor) throw new Error(`\`supabase status\` não informou ${nome}.`);
  return valor;
}
