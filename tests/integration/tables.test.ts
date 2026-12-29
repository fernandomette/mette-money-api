import { randomBytes } from 'node:crypto';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import * as tables from '../../src/database/tables.ts';
import { connectToDatabase } from './support/database';

// Cria, num banco temporário e vazio, as tabelas descritas em TypeScript e compara com as do banco
// de verdade. Quem escreve as duas descrições é o próprio PostgreSQL, então a comparação é exata.
describe('tabelas em TypeScript e no banco', () => {
  const name = `tables_ts_${randomBytes(6).toString('hex')}`;
  let real: postgres.Sql;
  let temporary: postgres.Sql;

  beforeAll(async () => {
    real = connectToDatabase();
    await real.unsafe(`create database ${name}`);
    const url = new URL(inject('databaseUrl'));
    url.pathname = name;
    temporary = postgres(url.href, { onnotice: () => {} });

    const empty = generateDrizzleJson({});
    const statements = await generateMigration(empty, generateDrizzleJson(tables, empty.id));
    await temporary.unsafe('create schema auth; create table auth.users (id uuid primary key);');
    await temporary.unsafe(statements.join('\n'));
  });

  afterAll(async () => {
    await temporary?.end();
    await real.unsafe(`drop database if exists ${name}`);
    await real.end();
  });

  it.each(Object.entries(DESCRIPTIONS))('%s iguais', async (_, query) => {
    const inDatabase = await readDescription(real, query);

    expect(inDatabase.length).toBeGreaterThan(0);
    expect(await readDescription(temporary, query)).toEqual(inDatabase);
  });

  // O Drizzle não descreve este tipo de chave: ela ficaria só na migration, sem comparação.
  it('nenhuma chave é conferida só no fim da transação', async () => {
    const keys = await real`
      select conname from pg_constraint
      where condeferrable and connamespace in ('public'::regnamespace, 'private'::regnamespace)`;

    expect(keys.map((key) => key.conname)).toEqual([]);
  });
});

const OUR_SCHEMAS = `('public'::regnamespace, 'private'::regnamespace)`;

const DESCRIPTIONS = {
  columns: `
    select format('%s.%s %s null=%s generated=%s identity=%s default=%s', c.oid::regclass, a.attname,
      format_type(a.atttypid, a.atttypmod), not a.attnotnull, a.attgenerated, a.attidentity,
      pg_get_expr(d.adbin, d.adrelid)) as item
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where c.relnamespace in ${OUR_SCHEMAS} and c.relkind in ('r', 'p')`,
  constraints: `
    select format('%s %s %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) as item
    from pg_constraint where connamespace in ${OUR_SCHEMAS} and not condeferrable`,
  indexes: `
    select pg_get_indexdef(indexrelid) as item
    from pg_index join pg_class c on c.oid = indexrelid where c.relnamespace in ${OUR_SCHEMAS}`,
};

async function readDescription(sql: postgres.Sql, query: string) {
  return sql.begin(async (tx) => {
    // Sem schema padrão, todo nome sai completo (`public.profiles`) nos dois bancos.
    await tx`set local search_path = pg_catalog`;
    const rows = await tx.unsafe(query);
    return rows.map((row) => row.item as string).sort();
  });
}
