import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

/**
 * O `.env` fica só na pasta principal do repositório, e todas as pastas de branch (`git worktree`) usam o
 * mesmo. O banco local é um só: com um arquivo por pasta, a senha sorteada em uma deixaria as outras sem
 * acesso. Fora de um repositório Git, é o `.env` da pasta atual.
 */
export function findEnvFile(folder = process.cwd()) {
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: folder,
    encoding: 'utf8',
  });
  // O `.git` compartilhado fica dentro da pasta principal, mesmo quando a chamada vem de outra pasta.
  return join(git.status === 0 ? dirname(git.stdout.trim()) : folder, '.env');
}
