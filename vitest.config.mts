import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs', 'netlify/**/*.test.ts'],
    environment: 'node',
  },
});
