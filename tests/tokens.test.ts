import { expect, it } from 'vitest';
import { gerarToken, hashDoToken } from '../src/tokens.ts';

it('cada token tem 32 bytes e é diferente', () => {
  expect(gerarToken()).toMatch(/^[0-9a-f]{64}$/);
  expect(gerarToken()).not.toBe(gerarToken());
});

// O valor é o mesmo que a função antiga do banco dava: convites já enviados continuam valendo.
it('o hash é SHA-256', () => {
  expect(hashDoToken('abc').toString('hex')).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
