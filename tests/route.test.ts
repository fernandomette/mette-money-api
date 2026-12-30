import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import packageJson from '../package.json' with { type: 'json' };
import { validate } from '../src/http/errors.ts';
import { route } from '../src/http/route.ts';

const call = (operation: () => Promise<object>, method = 'GET') =>
  route('GET', operation)(new Request('http://127.0.0.1/api/test', { method }));

describe('respostas do backend', () => {
  afterEach(() => vi.restoreAllMocks());

  it('devolve o resultado em JSON, sem cache', async () => {
    const response = await call(async () => ({ ok: true }));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('sorteia o request_id e ignora o que vier na chamada', async () => {
    const received: string[] = [];
    const operation = route('GET', async (_, requestId) => ({ total: received.push(requestId) }));
    const sent = '00000000-0000-4000-8000-000000000001';
    const response = await operation(
      new Request('http://127.0.0.1/api/test', { headers: { 'x-request-id': sent } }),
    );

    expect(received).toEqual([response.headers.get('x-request-id')]);
    expect(received).not.toContain(sent);
  });

  it('erro inesperado não vaza detalhe na resposta nem no log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cause = Object.assign(new Error('senha=segredo'), { code: '42501' });
    const response = await call(async () => {
      throw new Error('select segredo from tabela', { cause });
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'Não foi possível concluir. Tente de novo.' },
      version: packageJson.version,
    });
    const logged = String(log.mock.calls);
    expect(logged).not.toContain('segredo');
    expect(logged).toContain('42501');
    expect(logged).toContain(response.headers.get('x-request-id'));
  });

  it('entrada fora do formato responde 422 sem repetir o que foi enviado', async () => {
    const response = await call(async () => validate(z.strictObject({}), { user_id: 'segredo' }));

    expect(response.status).toBe(422);
    const body = await response.text();
    expect(body).toContain('invalid_input');
    expect(body).not.toMatch(/segredo|user_id/);
  });

  it('recusa outro método', async () => {
    expect((await call(async () => ({}), 'POST')).status).toBe(405);
  });
});
