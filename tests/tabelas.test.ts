import { readFileSync } from 'node:fs';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { expect, it } from 'vitest';
import * as tabelas from '../src/banco/tabelas.ts';

const META = 'supabase/migrations/meta';
const lerJson = (arquivo: string) => JSON.parse(readFileSync(`${META}/${arquivo}`, 'utf8'));

// Metade da conferência, sem banco: quem mudou a tabela em TypeScript gerou a migration dela.
// A outra metade, em tests/integracao/tabelas.test.ts, compara com o banco de verdade.
it('toda mudança em tabelas.ts tem migration gerada', async () => {
  const ultima = lerJson('_journal.json').entries.at(-1).tag.split('_')[0];
  const foto = lerJson(`${ultima}_snapshot.json`);

  const falta = await generateMigration(foto, generateDrizzleJson(tabelas, foto.id));

  expect(falta, 'rode `npm run db:generate -- --name <nome>`').toEqual([]);
});
