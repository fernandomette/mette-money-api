import type { TestProject } from 'vitest/node';
import { ehLocal, lerSupabaseLocal } from '../../../scripts/supabase-local.ts';
import { lerConfiguracao } from '../../../src/config.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    apiUrl: string;
    chavePublica: string;
    chaveSecreta: string;
    bancoUrl: string;
    backendUrl: string;
  }
}

// Roda uma vez, antes de todos os testes de integração. Os testes criam usuários e linhas que
// ficam no banco: nunca podem apontar para um banco remoto.
export default function preparar(project: TestProject) {
  project.provide('backendUrl', lerConfiguracaoLocal().DATABASE_URL);
  for (const [nome, valor] of Object.entries(lerSupabaseLocal())) {
    project.provide(nome as keyof ReturnType<typeof lerSupabaseLocal>, valor);
  }
}

function lerConfiguracaoLocal() {
  let configuracao: ReturnType<typeof lerConfiguracao>;
  try {
    configuracao = lerConfiguracao();
  } catch (causa) {
    throw new Error('Falta preparar o backend local. Rode `npm run db:backend`.', { cause: causa });
  }
  if (!ehLocal(configuracao.DATABASE_URL) || !ehLocal(configuracao.SUPABASE_URL)) {
    throw new Error('Os testes de integração só rodam contra o Supabase local (127.0.0.1).');
  }
  return configuracao;
}
