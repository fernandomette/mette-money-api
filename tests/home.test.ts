import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };
import { createLocalServer } from '../scripts/local-server.ts';

describe('página inicial da API', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['/', '/api'])('%s diz que está no ar e a versão, sem login', async (path) => {
    const server = await createLocalServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
      const expected = { name: 'Mette Money API', status: 'online', version: packageJson.version };

      vi.stubEnv('COMMIT_REF', 'abcdef1234567890');
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ...expected, commit: 'abcdef1' });

      for (const missingCommit of [undefined, '']) {
        vi.stubEnv('COMMIT_REF', missingCommit);
        expect(await (await fetch(url)).json()).toEqual({ ...expected, commit: null });
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
