import { defineConfig } from 'drizzle-kit';

// Usado só por `npm run db:generate`, que compara as tabelas em TypeScript com a última foto delas
// (supabase/migrations/meta) e escreve o SQL da diferença. Não conecta ao banco: quem aplica é a
// Supabase CLI, com `npm run db:migrate`.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/tables.ts',
  out: './supabase/migrations',
  // Nome no padrão da Supabase CLI: 20261228120000_nome.sql
  migrations: { prefix: 'supabase' },
});
