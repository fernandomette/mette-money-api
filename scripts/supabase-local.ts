import { execFileSync } from 'node:child_process';

const HOSTS_LOCAIS = ['127.0.0.1', 'localhost'];

export const ehLocal = (url: string) => HOSTS_LOCAIS.includes(new URL(url).hostname);

/**
 * Pergunta ao próprio Supabase local os endereços e as chaves, para não guardar chave no
 * repositório. Falha se ele estiver desligado ou se algum endereço não for desta máquina.
 */
export function lerSupabaseLocal() {
  const status = lerStatus();
  const exigir = (nome: string) => {
    const valor = status[nome];
    if (!valor) throw new Error(`\`supabase status\` não informou ${nome}.`);
    return valor;
  };
  const local = {
    apiUrl: exigir('API_URL'),
    bancoUrl: exigir('DB_URL'),
    chavePublica: exigir('PUBLISHABLE_KEY'),
    chaveSecreta: exigir('SECRET_KEY'),
  };
  if (!ehLocal(local.apiUrl) || !ehLocal(local.bancoUrl)) {
    throw new Error('Só funciona com o Supabase local (127.0.0.1).');
  }
  return local;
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
    throw new Error('Supabase local não respondeu. Ligue o Docker e rode `npm run db:start`.', {
      cause: causa,
    });
  }
}
