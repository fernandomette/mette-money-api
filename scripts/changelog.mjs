// Changelog por card: cada PR cria o próprio arquivo em `docs/changelog/`, e a release junta todos no
// `docs/CHANGELOG.md`. Assim dois PRs nunca editam o mesmo trecho e não há conflito.
//
// Uso:
//   node scripts/changelog.mjs check                 confere nome e conteúdo dos arquivos da pasta
//   node scripts/changelog.mjs pr                    confere o PR: título em PR_TITULO e a saída de
//                                                    `git diff --name-status --no-renames` na entrada padrão
//   node scripts/changelog.mjs release [DD/MM/AAAA]  junta os arquivos no CHANGELOG.md e os apaga
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DIR = 'docs/changelog';
const CHANGELOG = 'docs/CHANGELOG.md';
const README = 'README.md';

function fail(messages) {
  for (const message of messages) console.error(`[changelog] ${message}`);
  process.exit(1);
}

/** Lê os arquivos da pasta em ordem (card 9 antes do card 10) e devolve também os problemas achados. */
function readEntries() {
  const names = existsSync(DIR) ? readdirSync(DIR).filter((name) => name !== README) : [];
  names.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  const problems = [];
  const entries = names.map((name) => {
    const file = `${DIR}/${name}`;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(name)) {
      problems.push(`${file}: use só letras minúsculas sem acento, números e hífen, com final .md.`);
      return { file, text: '' };
    }
    if (!statSync(file).isFile()) {
      problems.push(`${file}: a pasta só aceita arquivos, sem subpastas.`);
      return { file, text: '' };
    }
    const text = readFileSync(path.join(DIR, name), 'utf8').replace(/\r\n/g, '\n').trim();
    const [title = '', ...body] = text.split('\n');
    if (!/^### \S/.test(title)) problems.push(`${file}: a primeira linha deve ser "### Título (DD/MM/AAAA)".`);
    if (body.join('').trim() === '') problems.push(`${file}: falta descrever o que mudou.`);
    // Um título de nível 1 ou 2 criaria uma release falsa no meio do CHANGELOG.md.
    if (/^##? /m.test(text)) problems.push(`${file}: não use títulos "#" ou "##".`);
    if (/^(?:<{7}|={7}|>{7})/m.test(text)) problems.push(`${file}: sobrou marca de conflito do Git.`);
    return { file, text };
  });
  return { entries, problems };
}

function check() {
  const { entries, problems } = readEntries();
  if (problems.length > 0) fail(problems);
  console.log(`[changelog] OK — ${entries.length} arquivo(s) aguardando a próxima release.`);
}

function checkPullRequest() {
  const title = process.env.PR_TITULO ?? '';
  if (title === '') fail(['Defina o título do PR na variável PR_TITULO.']);
  if (title === 'Homolog -> Main' || title === 'sync: Main -> Homolog') {
    console.log('[changelog] OK — release ou sincronização não precisa de arquivo próprio.');
    return;
  }

  const changes = readFileSync(0, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status = '', file = ''] = line.trim().split('\t');
      return { status, file };
    });
  if (changes.length === 0) fail(['A lista de arquivos do PR veio vazia.']);

  const problems = [];
  const card = /Etapa (\d{2}) - Card #(\d+) \//.exec(title);
  if (card) {
    const base = `etapa-${card[1]}-card-${card[2]}`;
    // Aceita um final livre, para o card que precisa de mais de um PR (ex.: etapa-01-card-19-limpeza.md).
    const expected = new RegExp(`^${DIR}/${base}(?:-[a-z0-9-]+)?\\.md$`);
    if (!changes.some(({ status, file }) => status !== 'D' && expected.test(file))) {
      problems.push(`Falta o arquivo deste card: crie ${DIR}/${base}.md (veja ${DIR}/${README}).`);
    }
  }
  // Só manutenção sem card (a preparação da release ou uma correção do histórico) edita o CHANGELOG.md.
  const maintenance = !card && /^(?:chore|docs): /.test(title);
  if (!maintenance && changes.some(({ file }) => file === CHANGELOG)) {
    problems.push(`Não edite ${CHANGELOG} neste PR: escreva em ${DIR}/. A release junta tudo.`);
  }
  if (problems.length > 0) fail(problems);
  console.log('[changelog] OK — o PR segue a regra do changelog.');
}

function release(date) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date)) fail([`Data inválida: "${date}". Use DD/MM/AAAA.`]);
  const { entries, problems } = readEntries();
  if (problems.length > 0) fail(problems);
  if (entries.length === 0) fail([`Nada para lançar: ${DIR}/ não tem arquivos.`]);

  const current = readFileSync(CHANGELOG, 'utf8').replace(/\r\n/g, '\n');
  // A nova seção entra logo acima da release mais recente.
  const position = current.search(/^## \[Release /m);
  if (position === -1) fail([`${CHANGELOG} não tem nenhuma seção "## [Release ".`]);

  const section = [`## [Release ${date}] (homolog -> main)`, ...entries.map(({ text }) => text)].join('\n\n');
  // Grava antes de apagar: se a gravação falhar, nenhum texto se perde.
  writeFileSync(CHANGELOG, `${current.slice(0, position)}${section}\n\n${current.slice(position)}`);
  for (const { file } of entries) rmSync(file);
  console.log(`[changelog] ${entries.length} arquivo(s) reunido(s) em "Release ${date}". Revise com: git diff`);
}

const [command, date] = process.argv.slice(2);
if (command === 'check') check();
else if (command === 'pr') checkPullRequest();
// Fuso fixo: perto da meia-noite, uma máquina em UTC daria a data do dia seguinte.
else if (command === 'release') release(date ?? new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }));
else fail(['Uso: node scripts/changelog.mjs <check | pr | release [DD/MM/AAAA]>']);
