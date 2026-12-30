import { configDefaults, defineConfig } from 'vitest/config';

// Testes unitários: rodam sem banco (`npm test`, inclusive no hook pre-push).
// Os de integração ficam em tests/integration e usam vitest.integration.config.mts.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs', 'netlify/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'tests/integration/**'],
    environment: 'node',
  },
});
