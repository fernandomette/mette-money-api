import { expect, it } from 'vitest';
import { generateToken, hashToken } from '../src/tokens.ts';

it('cada token tem 32 bytes e é diferente', () => {
  expect(generateToken()).toMatch(/^[0-9a-f]{64}$/);
  expect(generateToken()).not.toBe(generateToken());
});

// O valor é o mesmo que a função antiga do banco dava: convites já enviados continuam valendo.
it('o hash é SHA-256', () => {
  expect(hashToken('abc').toString('hex')).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
