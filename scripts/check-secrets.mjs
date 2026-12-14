#!/usr/bin/env node
// Verificador de segredos do Mette Money.
// Procura, nos arquivos que PODEM ir para o Git (rastreados + novos não ignorados),
// por arquivos proibidos (.env, planilhas, dumps, chaves) e por padrões de chaves/tokens.
// Uso: npm run check:secrets   (roda também no hook de pre-commit em .githooks/)
// Sai com código 1 se encontrar algo, bloqueando o commit.

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const SELF = 'scripts/check-secrets.mjs';

const forbiddenNames = [
  { re: /(^|\/)\.env(\..+)?$/i, allow: /(^|\/)\.env\.example$/i, why: 'arquivo de ambiente (.env) com valores locais' },
  { re: /\.(xlsx|xlsm|xls|ods)$/i, why: 'planilha (pode conter dados financeiros)' },
  { re: /\.(dump|backup|bak|sqlite\d?|db)$/i, why: 'dump/backup de banco de dados' },
  { re: /\.(pem|key|p12|pfx|jks|keystore|p8)$/i, why: 'chave/certificado privado' },
  { re: /(^|\/)(backups|private)\//i, why: 'pasta privada de backups' },
  { re: /(^|\/)signing_keys\.json$/i, why: 'chaves de assinatura JWT' },
];

const secretPatterns = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, why: 'chave privada' },
  { re: /\beyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, why: 'token JWT (ex.: chave anon/service_role do Supabase)' },
  { re: /\bsb_(secret|publishable)_[A-Za-z0-9_-]{16,}/, why: 'chave do Supabase' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/, why: 'token do GitHub' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, why: 'chave de acesso AWS' },
  { re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/, why: 'chave da API Resend' },
  { re: /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/, why: 'chave secreta de pagamento' },
  { re: /\bnfp_[A-Za-z0-9]{30,}/, why: 'token da Netlify' },
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}/, why: 'chave da API Anthropic (Claude)' },
  { re: /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/, why: 'chave de API de LLM (formato sk-)' },
  { re: /postgres(ql)?:\/\/[^:\s/]+:[^@\s]{3,}@(?!127\.0\.0\.1|localhost)/i, why: 'string de conexão com senha para banco remoto' },
];

const textExt = /\.(m?[jt]sx?|json|jsonc|md|mdx|sql|toml|ya?ml|css|html|txt|example|env|sh|ps1|gitignore|gitattributes|nvmrc)$/i;

function listCandidateFiles() {
  const out = execFileSync('git', ['ls-files', '-c', '-o', '--exclude-standard', '-z'], { encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

const problems = [];

for (const file of listCandidateFiles()) {
  const norm = file.replace(/\\/g, '/');

  for (const rule of forbiddenNames) {
    if (rule.re.test(norm) && !(rule.allow && rule.allow.test(norm))) {
      problems.push(`${norm}: ${rule.why}`);
    }
  }

  if (norm === SELF || !(textExt.test(norm) || !norm.includes('.'))) continue;

  let content;
  try {
    if (statSync(file).size > 2 * 1024 * 1024) continue;
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }

  content.split(/\r?\n/).forEach((line, i) => {
    for (const p of secretPatterns) {
      if (p.re.test(line)) problems.push(`${norm}:${i + 1}: possível ${p.why}`);
    }
  });
}

if (problems.length) {
  console.error('\n[check-secrets] BLOQUEADO — possível informação sigilosa:\n');
  for (const p of problems) console.error('  - ' + p);
  console.error('\nRemova o conteúdo (ou adicione o arquivo ao .gitignore) antes de commitar.');
  console.error('Se um segredo real já foi enviado ao GitHub: revogue/troque a chave imediatamente.\n');
  process.exit(1);
}

console.log('[check-secrets] OK — nenhum arquivo proibido ou padrão de segredo encontrado.');
