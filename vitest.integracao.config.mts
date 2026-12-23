import { defineConfig } from 'vitest/config';

// Testes de integração: chamam a API do Supabase local como o app chamaria.
// Precisam do Supabase ligado (`npm run db:start`). Rodam com `npm run test:integracao`.
export default defineConfig({
  test: {
    include: ['tests/integracao/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/integracao/apoio/preparar.ts'],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
