import { randomBytes } from 'node:crypto';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import * as tabelas from '../../src/banco/tabelas.ts';
import { conectarAoBanco } from './apoio/banco';

// Cria, num banco temporário e vazio, as tabelas descritas em TypeScript e compara com as do banco
// de verdade. Quem escreve as duas descrições é o próprio PostgreSQL, então a comparação é exata.
describe('tabelas em TypeScript e no banco', () => {
  const nome = `tabelas_ts_${randomBytes(6).toString('hex')}`;
  let real: postgres.Sql;
  let temporario: postgres.Sql;

  beforeAll(async () => {
    real = conectarAoBanco();
    await real.unsafe(`create database ${nome}`);
    const url = new URL(inject('bancoUrl'));
    url.pathname = nome;
    temporario = postgres(url.href, { onnotice: () => {} });

    const vazio = generateDrizzleJson({});
    const comandos = await generateMigration(vazio, generateDrizzleJson(tabelas, vazio.id));
    // As regras de RLS chamam funções que só existem nas migrations: aqui basta o nome e o tipo delas.
    await temporario.unsafe(`
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql as 'select null::uuid';
    `);
    const primeiraRegra = comandos.findIndex((comando) => comando.startsWith('CREATE POLICY'));
    await temporario.unsafe(comandos.slice(0, primeiraRegra).join('\n'));
    await temporario.unsafe(`
      create function private.sessao_aprovada() returns boolean language sql as 'select false';
      create function private.ambientes_liberados(papeis text[] default '{}') returns setof uuid
        language sql as 'select null::uuid';
      create function private.companhias_liberadas(papeis text[] default '{}') returns setof uuid
        language sql as 'select null::uuid';
    `);
    await temporario.unsafe(comandos.slice(primeiraRegra).join('\n'));
  });

  afterAll(async () => {
    await temporario?.end();
    await real.unsafe(`drop database if exists ${nome}`);
    await real.end();
  });

  it.each(Object.entries(DESCRICOES))('%s iguais', async (_, consulta) => {
    const noBanco = await descrever(real, consulta);

    expect(noBanco.length).toBeGreaterThan(0);
    expect(await descrever(temporario, consulta)).toEqual(noBanco);
  });

  // O Drizzle não descreve este tipo de chave. Uma nova só entra aqui de propósito.
  it('nenhuma chave é conferida só no fim da transação', async () => {
    const chaves = await real`
      select conname from pg_constraint
      where condeferrable and connamespace in ('public'::regnamespace, 'private'::regnamespace)`;

    expect(chaves.map((chave) => chave.conname)).toEqual([]);
  });
});

const NOSSOS = `('public'::regnamespace, 'private'::regnamespace)`;

const DESCRICOES = {
  colunas: `
    select format('%s.%s %s null=%s gerada=%s identidade=%s padrao=%s', c.oid::regclass, a.attname,
      format_type(a.atttypid, a.atttypmod), not a.attnotnull, a.attgenerated, a.attidentity,
      pg_get_expr(d.adbin, d.adrelid)) as item
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where c.relnamespace in ${NOSSOS} and c.relkind in ('r', 'p')`,
  restricoes: `
    select format('%s %s %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) as item
    from pg_constraint where connamespace in ${NOSSOS} and not condeferrable`,
  indices: `
    select pg_get_indexdef(indexrelid) as item
    from pg_index join pg_class c on c.oid = indexrelid where c.relnamespace in ${NOSSOS}`,
  'RLS ligado': `
    select format('%s %s %s', oid::regclass, relrowsecurity, relforcerowsecurity) as item
    from pg_class where relnamespace in ${NOSSOS} and relkind in ('r', 'p')`,
  'regras de RLS': `
    select row(p.*)::text as item from pg_policies p where schemaname in ('public', 'private')`,
};

async function descrever(sql: postgres.Sql, consulta: string) {
  return sql.begin(async (tx) => {
    // Sem schema padrão, todo nome sai completo (`public.profiles`) nos dois bancos.
    await tx`set local search_path = pg_catalog`;
    const linhas = await tx.unsafe(consulta);
    return linhas.map((linha) => linha.item as string).sort();
  });
}
