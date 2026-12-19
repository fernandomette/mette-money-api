import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Roda o script de verdade, numa pasta temporária, para não tocar no changelog do projeto.
const script = path.resolve(import.meta.dirname, '../scripts/changelog.mjs');
const history = '# Changelog\n\n## [Não lançado]\n\nVeja `docs/changelog/`.\n\n## [Release 01/12/2026]\n\n### Antigo\n\n- a\n';
let dir;

const write = (file, text) => writeFileSync(path.join(dir, file), text);
const entry = (name, text) => write(`docs/changelog/${name}`, text);

function run(args, options = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    input: options.input ?? '',
    env: { ...process.env, PR_TITULO: options.title ?? '' },
  });
  return { ok: result.status === 0, output: result.stdout + result.stderr };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'changelog-'));
  mkdirSync(path.join(dir, 'docs/changelog'), { recursive: true });
  write('docs/CHANGELOG.md', history);
  entry('README.md', '# Regras\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('changelog check', () => {
  it('aceita arquivo no formato e ignora o README', () => {
    entry('etapa-01-card-14.md', '### Telas (15/12/2026)\n\n- Login.\n');
    const result = run(['check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('1 arquivo(s)');
  });

  it.each([
    ['Card 14.md', '### Telas\n\n- a\n', 'letras minúsculas'],
    ['card-14.md', '- a\n', 'primeira linha'],
    ['card-14.md', '### Telas\n', 'falta descrever'],
    ['card-14.md', '### Telas\n\n## [Release falsa]\n', 'não use títulos'],
    ['card-14.md', '### Telas\n\n<<<<<<< HEAD\n- a\n', 'marca de conflito'],
  ])('recusa %s com conteúdo %j', (name, text, message) => {
    entry(name, text);
    const result = run(['check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain(message);
  });
});

it('changelog check recusa subpasta', () => {
  mkdirSync(path.join(dir, 'docs/changelog/pasta.md'));
  const result = run(['check']);
  expect(result.ok).toBe(false);
  expect(result.output).toContain('sem subpastas');
});

describe('changelog pr', () => {
  const title = 'feat: Etapa 01 - Card #14 / telas de acesso';

  it.each([
    ['card com o seu arquivo', title, 'A\tdocs/changelog/etapa-01-card-14.md\n'],
    ['segundo PR do mesmo card', title, 'A\tdocs/changelog/etapa-01-card-14-limpeza.md\n'],
    ['release', 'Homolog -> Main', 'M\tdocs/CHANGELOG.md\n'],
    ['sincronização', 'sync: Main -> Homolog', 'M\tdocs/CHANGELOG.md\n'],
    ['preparação da release', 'chore: changelog da release', 'M\tdocs/CHANGELOG.md\n'],
    ['manutenção sem card', 'ci: ajustar cache', 'M\t.github/workflows/ci.yml\n'],
  ])('aceita %s', (_case, prTitle, input) => {
    expect(run(['pr'], { title: prTitle, input })).toMatchObject({ ok: true });
  });

  it.each([
    ['card sem arquivo', title, 'M\tsrc/a.ts\n', 'etapa-01-card-14.md'],
    ['arquivo de outro card', title, 'A\tdocs/changelog/etapa-01-card-145.md\n', 'Falta o arquivo'],
    ['arquivo apagado', title, 'D\tdocs/changelog/etapa-01-card-14.md\n', 'Falta o arquivo'],
    ['card que edita o CHANGELOG', title, 'A\tdocs/changelog/etapa-01-card-14.md\nM\tdocs/CHANGELOG.md\n', 'Não edite'],
    ['HotFix que edita o CHANGELOG', 'fix: total', 'M\tdocs/CHANGELOG.md\n', 'Não edite'],
    ['lista vazia', title, '', 'vazia'],
    ['título ausente', '', 'M\ta\n', 'PR_TITULO'],
  ])('recusa %s', (_case, prTitle, input, message) => {
    const result = run(['pr'], { title: prTitle, input });
    expect(result.ok).toBe(false);
    expect(result.output).toContain(message);
  });
});

describe('changelog release', () => {
  it('junta em ordem acima da última release, preserva o histórico e apaga os arquivos', () => {
    entry('etapa-01-card-10.md', '### Dez\n\n- dez\n');
    entry('etapa-01-card-9.md', '### Nove\r\n\r\n- nove\r\n');
    expect(run(['release', '20/12/2026'])).toMatchObject({ ok: true });

    const position = history.indexOf('## [Release 01/12/2026]');
    expect(readFileSync(path.join(dir, 'docs/CHANGELOG.md'), 'utf8')).toBe(
      `${history.slice(0, position)}## [Release 20/12/2026] (homolog -> main)\n\n### Nove\n\n- nove\n\n### Dez\n\n- dez\n\n${history.slice(position)}`,
    );
    expect(existsSync(path.join(dir, 'docs/changelog/etapa-01-card-9.md'))).toBe(false);
    expect(existsSync(path.join(dir, 'docs/changelog/README.md'))).toBe(true);
  });

  it.each([
    ['sem arquivos', '20/12/2026', null, 'Nada para lançar'],
    ['data inválida', '2026-12-20', '### A\n\n- a\n', 'Data inválida'],
    ['arquivo inválido', '20/12/2026', 'sem título\n', 'primeira linha'],
  ])('não altera nada: %s', (_case, date, text, message) => {
    if (text !== null) entry('card-1.md', text);
    const result = run(['release', date]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain(message);
    expect(readFileSync(path.join(dir, 'docs/CHANGELOG.md'), 'utf8')).toBe(history);
    if (text !== null) expect(existsSync(path.join(dir, 'docs/changelog/card-1.md'))).toBe(true);
  });
});
