import { configDefaults, defineConfig } from 'vitest/config';

// Testes unitários: rodam sem banco (`npm test`, inclusive no hook pre-push).
// Os de integração ficam em tests/integracao e usam vitest.integracao.config.mts.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs', 'netlify/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/integracao/**'],
    environment: 'node',
  },
});
