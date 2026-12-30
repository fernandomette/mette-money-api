import { readFileSync } from 'node:fs';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { expect, it } from 'vitest';
import * as tables from '../src/database/tables.ts';

const META = 'supabase/migrations/meta';
const readJson = (file: string) => JSON.parse(readFileSync(`${META}/${file}`, 'utf8'));

// Metade da conferência, sem banco: quem mudou a tabela em TypeScript gerou a migration dela.
// A outra metade, em tests/integration/tables.test.ts, compara com o banco de verdade.
it('toda mudança em tables.ts tem migration gerada', async () => {
  const last = readJson('_journal.json').entries.at(-1).tag.split('_')[0];
  const snapshot = readJson(`${last}_snapshot.json`);

  const missing = await generateMigration(snapshot, generateDrizzleJson(tables, snapshot.id));

  expect(missing, 'rode `npm run db:generate -- --name <nome>`').toEqual([]);
});
