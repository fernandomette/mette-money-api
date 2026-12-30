import type { TestProject } from 'vitest/node';
import { isLocal, readLocalSupabase } from '../../../scripts/supabase-local.ts';
import { readConfig } from '../../../src/config.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    apiUrl: string;
    publishableKey: string;
    secretKey: string;
    mailpitUrl: string;
    databaseUrl: string;
    backendUrl: string;
  }
}

// Roda uma vez, antes de todos os testes de integração. Os testes criam usuários e linhas que
// ficam no banco: nunca podem apontar para um banco remoto.
export default function setup(project: TestProject) {
  project.provide('backendUrl', readLocalConfig().DATABASE_URL);
  for (const [name, value] of Object.entries(readLocalSupabase())) {
    project.provide(name as keyof ReturnType<typeof readLocalSupabase>, value);
  }
}

function readLocalConfig() {
  let config: ReturnType<typeof readConfig>;
  try {
    config = readConfig();
  } catch (cause) {
    throw new Error('Falta preparar o backend local. Rode `npm run db:backend`.', { cause });
  }
  if (!isLocal(config.DATABASE_URL) || !isLocal(config.SUPABASE_URL)) {
    throw new Error('Os testes de integração só rodam contra o Supabase local (127.0.0.1).');
  }
  return config;
}
