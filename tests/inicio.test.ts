import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import pacote from '../package.json' with { type: 'json' };
import { criarServidor } from '../scripts/servidor-local.ts';

describe('página inicial da API', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['/', '/api'])('%s diz que está no ar e a versão, sem login', async (caminho) => {
    const servidor = await criarServidor();
    await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
    try {
      const endereco = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}${caminho}`;
      const esperado = { nome: 'Mette Money API', situacao: 'no ar', versao: pacote.version };

      vi.stubEnv('COMMIT_REF', 'abcdef1234567890');
      const resposta = await fetch(endereco);
      expect(resposta.status).toBe(200);
      expect(await resposta.json()).toEqual({ ...esperado, commit: 'abcdef1' });

      for (const semCommit of [undefined, '']) {
        vi.stubEnv('COMMIT_REF', semCommit);
        expect(await (await fetch(endereco)).json()).toEqual({ ...esperado, commit: null });
      }
    } finally {
      await new Promise((pronto) => servidor.close(pronto));
    }
  });
});
