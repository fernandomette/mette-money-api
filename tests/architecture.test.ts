import { readdirSync, readFileSync } from 'node:fs';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { TABLE_RULES, type TableName } from '../src/database/table-rules.ts';
import * as tables from '../src/database/tables.ts';

// D38: se uma rota ou regra puder falar com o banco sem passar pelo repositório, o filtro de ambiente e
// a auditoria viram opcionais. Este teste é o que impede isso.
const FORBIDDEN =
  /\b(?:from|import|require)\b\s*\(?\s*['"`](?:drizzle-orm|postgres|pg)(?:\/[^'"`]*)?['"`]|['"`][^'"`]*\/(?:tables|connection|access)(?:\.[cm]?[jt]s)?['"`]/;

const usesDatabaseDirectly = (code: string) => FORBIDDEN.test(code);

const files = ['src', 'netlify']
  .flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => `${dir}/${name}`),
  )
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => /\.[cm]?[jt]s$/.test(name));

describe('só o repositório fala com o banco', () => {
  it('nenhum arquivo fora de src/database usa o Drizzle, a conexão ou as tabelas', () => {
    const outside = files.filter((name) => !name.startsWith('src/database/'));
    expect(outside.length).toBeGreaterThan(5);

    expect(outside.filter((name) => usesDatabaseDirectly(readFileSync(name, 'utf8')))).toEqual([]);
  });

  it('src/database não ganha arquivo novo sem alguém notar', () => {
    expect(files.filter((name) => name.startsWith('src/database/')).sort()).toEqual([
      'src/database/access.ts',
      'src/database/connection.ts',
      'src/database/repository.ts',
      'src/database/table-rules.ts',
      'src/database/tables.ts',
    ]);
  });

  it.each([
    `import { eq } from 'drizzle-orm';`,
    `import { drizzle } from "drizzle-orm/postgres-js";`,
    `import postgres from 'postgres';`,
    `import 'postgres';`,
    `const { sql } = await import('drizzle-orm');`,
    `import {\n  profiles,\n} from '../../src/database/tables.ts';`,
    `export * from './database/connection';`,
    `import { isSessionApproved } from '../database/access.ts';`,
  ])('a conferência aponta: %s', (code) => {
    expect(usesDatabaseDirectly(code)).toBe(true);
  });

  it('e aceita o repositório', () => {
    expect(usesDatabaseDirectly(`import { asUser } from '../../src/database/repository.ts';`)).toBe(false);
  });
});

it('a chave secreta só é lida na configuração e usada para criar o login', () => {
  const users = files.filter((name) => readFileSync(name, 'utf8').includes('SUPABASE_SECRET_KEY'));
  expect(users.sort()).toEqual(['src/authentication.ts', 'src/config.ts']);
});

const names = Object.keys(TABLE_RULES) as TableName[];
const columnsOf = (name: TableName) => getTableColumns(tables[name] as PgTable);

describe('regras de cada tabela', () => {
  it.each(names)('%s: a chave é a chave primária', (name) => {
    const { primaryKeys } = getTableConfig(tables[name] as PgTable);
    const composite = primaryKeys[0]?.columns.map((column) => column.name);
    const simple = Object.values(columnsOf(name)).filter((c) => c.primary).map((c) => c.name);

    expect(TABLE_RULES[name].key.map((field) => columnsOf(name)[field].name)).toEqual(composite ?? simple);
  });

  it('toda tabela com workspace_id é filtrada pelo ambiente e audita de qual ele é', () => {
    const workspaceTables = names.filter((name) => 'workspaceId' in columnsOf(name));
    expect(workspaceTables).toEqual(['workspaceMembers']);

    for (const name of workspaceTables) {
      expect(TABLE_RULES[name].workspace, name).toBe('workspaceId');
      expect(TABLE_RULES[name].audited, name).toContain('workspaceId');
    }
  });

  it('toda tabela com company_id é filtrada pela companhia e audita de qual ela é', () => {
    const companyTables = names.filter((name) => 'companyId' in columnsOf(name));
    expect(companyTables).toEqual(['companyMembers', 'workspaces', 'companyInvitations']);

    for (const name of companyTables) {
      expect(TABLE_RULES[name].company, name).toBe('companyId');
      expect(TABLE_RULES[name].audited, name).toContain('companyId');
    }
  });

  // Aberta pela companhia, a tabela mostraria os dados de um ambiente inativo.
  it('tabela do ambiente não é alcançada pela companhia', () => {
    const workspaceTables = names.filter((name) => 'workspaceId' in columnsOf(name));
    expect(workspaceTables.filter((name) => TABLE_RULES[name].company)).toEqual([]);
  });

  // D36: ele não vê dado de companhia nenhuma.
  it('o Super Admin Master só alcança os convites para criar companhia', () => {
    expect(names.filter((name) => TABLE_RULES[name].master)).toEqual(['companyCreationGrants']);
  });

  // Exceção nova só entra aqui de propósito, à vista de quem revisa.
  it('nenhuma coluna de segredo ou dado pessoal é auditada, só o nome da companhia e do ambiente', () => {
    const suspicious = names.flatMap((name) =>
      TABLE_RULES[name].audited
        .map((field) => `${getTableName(tables[name] as PgTable)}.${columnsOf(name)[field].name}`)
        .filter((column) =>
          /\.(?=.*(hash|token|secret|password|credential|code|session|mail|name|browser|phone|document))/.test(column),
        ),
    );

    expect(suspicious).toEqual(['companies.name', 'workspaces.name']);
  });
});
