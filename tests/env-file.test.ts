import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findEnvFile } from '../scripts/env-file.ts';

describe('onde fica o .env', () => {
  let root: string;
  let main: string;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: main, stdio: 'pipe' });

  beforeEach(() => {
    // Dentro de um hook do Git, estas variáveis apontariam para o repositório de verdade.
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) vi.stubEnv(name, undefined);
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'env-file-')));
    main = join(root, 'main');
    mkdirSync(main);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('é o mesmo para a pasta principal, uma subpasta e uma pasta de branch', () => {
    git('init', '-q');
    git('-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', 'commit', '-q', '--allow-empty', '-m', 'x');
    git('worktree', 'add', '-q', '-b', 'other', join(root, 'other'));
    mkdirSync(join(main, 'sub'));

    for (const folder of [main, join(main, 'sub'), join(root, 'other')]) {
      expect(findEnvFile(folder)).toBe(join(main, '.env'));
    }
  });

  it('fora de um repositório Git, é o da própria pasta', () => {
    expect(findEnvFile(main)).toBe(join(main, '.env'));
  });
});
