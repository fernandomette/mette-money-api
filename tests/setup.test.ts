import { describe, expect, it } from 'vitest';

// Teste de fumaça: garante que o runner está configurado.
// Testes do banco (RLS, RPCs) ficam em supabase/tests e rodam com `npm run db:test`.
describe('ambiente de testes', () => {
  it('executa o vitest', () => {
    expect(1 + 1).toBe(2);
  });
});
