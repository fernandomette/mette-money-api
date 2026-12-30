import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { findEnvFile } from './scripts/env-file.ts';

// O backend testado lê a configuração do `.env` da pasta principal, gravado por `npm run db:backend`.
const envFile = findEnvFile();
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Testes de integração: chamam a API do Supabase local e o backend como o app chamaria.
// Precisam do Supabase ligado (`npm run db:start`) e do backend preparado (`npm run db:backend`).
// Rodam com `npm run test:integration`.
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/integration/support/setup.ts'],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
