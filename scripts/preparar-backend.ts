// Libera a entrada do backend no banco local: `npm run db:backend`.
//
// Sorteia uma senha para o usuário `app_backend` e grava no `.env` (ignorado pelo Git) os três
// valores de que o backend precisa. O resto do `.env` não muda. A senha não aparece na tela.
//
// Rode uma vez por clone e de novo depois de recriar o banco. Cada execução troca a senha.

import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { lerSupabaseLocal } from './supabase-local.ts';

const local = lerSupabaseLocal();
const senha = randomBytes(32).toString('hex');

const sql = postgres(local.bancoUrl, { max: 1 });
try {
  const [papel] = await sql`select 1 from pg_roles where rolname = 'app_backend'`;
  if (!papel) {
    throw new Error('O usuário app_backend ainda não existe. Rode `npm run db:migrate` antes.');
  }
  // `alter role` não aceita parâmetro. A senha é só hexadecimal, sorteada aqui.
  await sql.unsafe(`alter role app_backend login password '${senha}'`);
} finally {
  await sql.end();
}

const endereco = new URL(local.bancoUrl);
endereco.username = 'app_backend';
endereco.password = senha;

if (!existsSync('.env')) copyFileSync('.env.example', '.env');
let conteudo = readFileSync('.env', 'utf8');
for (const [nome, valor] of Object.entries({
  SUPABASE_URL: local.apiUrl,
  SUPABASE_PUBLISHABLE_KEY: local.chavePublica,
  DATABASE_URL: endereco.href,
})) {
  const linha = new RegExp(`^${nome}=.*$`, 'm');
  conteudo = linha.test(conteudo)
    ? conteudo.replace(linha, () => `${nome}=${valor}`)
    : `${conteudo.trimEnd()}\n${nome}=${valor}\n`;
}
writeFileSync('.env', conteudo);

console.log('Pronto: senha nova do app_backend criada e gravada só no .env.');
