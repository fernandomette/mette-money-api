// Libera a entrada do backend no banco local: `npm run db:backend`.
//
// Sorteia uma senha para o usuário `app_backend` e grava no `.env` da pasta principal (ignorado pelo Git) os
// valores de que o backend precisa. O resto do `.env` não muda. A senha não aparece na tela.
//
// Rode uma vez por clone e de novo depois de recriar o banco, de qualquer pasta. Cada execução troca a
// senha para todas as pastas: um backend que já estiver ligado precisa ser reiniciado.

import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { findEnvFile } from './env-file.ts';
import { readLocalSupabase } from './supabase-local.ts';

const local = readLocalSupabase();
const password = randomBytes(32).toString('hex');

const sql = postgres(local.databaseUrl, { max: 1 });
try {
  const [role] = await sql`select 1 from pg_roles where rolname = 'app_backend'`;
  if (!role) {
    throw new Error('O usuário app_backend ainda não existe. Rode `npm run db:migrate` antes.');
  }
  // `alter role` não aceita parâmetro. A senha é só hexadecimal, sorteada aqui.
  await sql.unsafe(`alter role app_backend login password '${password}'`);
} finally {
  await sql.end();
}

const url = new URL(local.databaseUrl);
url.username = 'app_backend';
url.password = password;

const envFile = findEnvFile();
if (!existsSync(envFile)) copyFileSync('.env.example', envFile);
let content = readFileSync(envFile, 'utf8');
for (const [name, value] of Object.entries({
  SUPABASE_URL: local.apiUrl,
  SUPABASE_PUBLISHABLE_KEY: local.publishableKey,
  SUPABASE_SECRET_KEY: local.secretKey,
  DATABASE_URL: url.href,
  MAILPIT_URL: local.mailpitUrl,
  // Onde o app abre em desenvolvimento.
  APP_URL: 'http://localhost:8081',
})) {
  const line = new RegExp(`^${name}=.*$`, 'm');
  content = line.test(content)
    ? content.replace(line, () => `${name}=${value}`)
    : `${content.trimEnd()}\n${name}=${value}\n`;
}
writeFileSync(envFile, content);

console.log(`Pronto: senha nova do app_backend criada e gravada só em ${envFile}.`);
