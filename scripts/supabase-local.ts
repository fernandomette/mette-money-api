import { execFileSync } from 'node:child_process';

const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];

export const isLocal = (url: string) => LOCAL_HOSTS.includes(new URL(url).hostname);

/**
 * Pergunta ao próprio Supabase local os endereços e as chaves, para não guardar chave no
 * repositório. Falha se ele estiver desligado ou se algum endereço não for desta máquina.
 */
export function readLocalSupabase() {
  const status = readStatus();
  const getRequired = (name: string) => {
    const value = status[name];
    if (!value) throw new Error(`\`supabase status\` não informou ${name}.`);
    return value;
  };
  const local = {
    apiUrl: getRequired('API_URL'),
    databaseUrl: getRequired('DB_URL'),
    publishableKey: getRequired('PUBLISHABLE_KEY'),
    secretKey: getRequired('SECRET_KEY'),
    mailpitUrl: getRequired('MAILPIT_URL'),
  };
  if (!isLocal(local.apiUrl) || !isLocal(local.databaseUrl)) {
    throw new Error('Só funciona com o Supabase local (127.0.0.1).');
  }
  return local;
}

function readStatus(): Record<string, string> {
  try {
    const output = execFileSync(
      process.execPath,
      ['node_modules/supabase/dist/supabase.js', 'status', '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(output);
  } catch (cause) {
    throw new Error('Supabase local não respondeu. Ligue o Docker e rode `npm run db:start`.', {
      cause,
    });
  }
}
