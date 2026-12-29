import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import packageJson from '../package.json' with { type: 'json' };
import { validar } from '../src/http/erros.ts';
import { rota } from '../src/http/rota.ts';

const chamar = (operacao: () => Promise<object>, method = 'GET') =>
  rota('GET', operacao)(new Request('http://127.0.0.1/api/teste', { method }));

describe('respostas do backend', () => {
  afterEach(() => vi.restoreAllMocks());

  it('devolve o resultado em JSON, sem cache', async () => {
    const resposta = await chamar(async () => ({ ok: true }));

    expect(resposta.status).toBe(200);
    expect(resposta.headers.get('cache-control')).toBe('no-store');
    expect(await resposta.json()).toEqual({ ok: true });
  });

  it('sorteia o request_id e ignora o que vier na chamada', async () => {
    const recebidos: string[] = [];
    const operacao = rota('GET', async (_, requestId) => ({ total: recebidos.push(requestId) }));
    const enviado = '00000000-0000-4000-8000-000000000001';
    const resposta = await operacao(
      new Request('http://127.0.0.1/api/teste', { headers: { 'x-request-id': enviado } }),
    );

    expect(recebidos).toEqual([resposta.headers.get('x-request-id')]);
    expect(recebidos).not.toContain(enviado);
  });

  it('erro inesperado não vaza detalhe na resposta nem no log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const causa = Object.assign(new Error('senha=segredo'), { code: '42501' });
    const resposta = await chamar(async () => {
      throw new Error('select segredo from tabela', { cause: causa });
    });

    expect(resposta.status).toBe(500);
    expect(await resposta.json()).toEqual({
      erro: { codigo: 'erro_interno', mensagem: 'Não foi possível concluir. Tente de novo.' },
      version: packageJson.version,
    });
    const registrado = String(log.mock.calls);
    expect(registrado).not.toContain('segredo');
    expect(registrado).toContain('42501');
    expect(registrado).toContain(resposta.headers.get('x-request-id'));
  });

  it('entrada fora do formato responde 422 sem repetir o que foi enviado', async () => {
    const resposta = await chamar(async () => validar(z.strictObject({}), { user_id: 'segredo' }));

    expect(resposta.status).toBe(422);
    const corpo = await resposta.text();
    expect(corpo).toContain('entrada_invalida');
    expect(corpo).not.toMatch(/segredo|user_id/);
  });

  it('recusa outro método', async () => {
    expect((await chamar(async () => ({}), 'POST')).status).toBe(405);
  });
});
