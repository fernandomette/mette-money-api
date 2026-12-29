import { readdirSync, readFileSync } from 'node:fs';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { REGRAS, type NomeDaTabela } from '../src/banco/regras-das-tabelas.ts';
import * as tabelas from '../src/banco/tabelas.ts';

// D38: se uma rota ou regra puder falar com o banco sem passar pelo repositório, o filtro de ambiente e
// a auditoria viram opcionais. Este teste é o que impede isso.
const PROIBIDOS =
  /\b(?:from|import|require)\b\s*\(?\s*['"`](?:drizzle-orm|postgres|pg)(?:\/[^'"`]*)?['"`]|['"`][^'"`]*\/(?:tabelas|conexao|acesso)(?:\.[cm]?[jt]s)?['"`]/;

const usaOBancoDireto = (codigo: string) => PROIBIDOS.test(codigo);

const arquivos = ['src', 'netlify']
  .flatMap((pasta) =>
    readdirSync(pasta, { recursive: true, encoding: 'utf8' }).map((nome) => `${pasta}/${nome}`),
  )
  .map((nome) => nome.replaceAll('\\', '/'))
  .filter((nome) => /\.[cm]?[jt]s$/.test(nome));

describe('só o repositório fala com o banco', () => {
  it('nenhum arquivo fora de src/banco usa o Drizzle, a conexão ou as tabelas', () => {
    const fora = arquivos.filter((nome) => !nome.startsWith('src/banco/'));
    expect(fora.length).toBeGreaterThan(5);

    expect(fora.filter((nome) => usaOBancoDireto(readFileSync(nome, 'utf8')))).toEqual([]);
  });

  it('src/banco não ganha arquivo novo sem alguém notar', () => {
    expect(arquivos.filter((nome) => nome.startsWith('src/banco/')).sort()).toEqual([
      'src/banco/acesso.ts',
      'src/banco/conexao.ts',
      'src/banco/regras-das-tabelas.ts',
      'src/banco/repositorio.ts',
      'src/banco/tabelas.ts',
    ]);
  });

  it.each([
    `import { eq } from 'drizzle-orm';`,
    `import { drizzle } from "drizzle-orm/postgres-js";`,
    `import postgres from 'postgres';`,
    `import 'postgres';`,
    `const { sql } = await import('drizzle-orm');`,
    `import {\n  profiles,\n} from '../../src/banco/tabelas.ts';`,
    `export * from './banco/conexao';`,
    `import { sessaoAprovada } from '../banco/acesso.ts';`,
  ])('a conferência aponta: %s', (codigo) => {
    expect(usaOBancoDireto(codigo)).toBe(true);
  });

  it('e aceita o repositório', () => {
    expect(usaOBancoDireto(`import { comoUsuario } from '../../src/banco/repositorio.ts';`)).toBe(false);
  });
});

const nomes = Object.keys(REGRAS) as NomeDaTabela[];
const colunasDe = (nome: NomeDaTabela) => getTableColumns(tabelas[nome] as PgTable);

describe('regras de cada tabela', () => {
  it.each(nomes)('%s: a chave é a chave primária', (nome) => {
    const { primaryKeys } = getTableConfig(tabelas[nome] as PgTable);
    const composta = primaryKeys[0]?.columns.map((coluna) => coluna.name);
    const simples = Object.values(colunasDe(nome)).filter((c) => c.primary).map((c) => c.name);

    expect(REGRAS[nome].chave.map((parte) => colunasDe(nome)[parte].name)).toEqual(composta ?? simples);
  });

  it('toda tabela com workspace_id é filtrada pelo ambiente e audita de qual ele é', () => {
    const doAmbiente = nomes.filter((nome) => 'workspaceId' in colunasDe(nome));
    expect(doAmbiente).toEqual(['workspaceMembers', 'workspaceInvitations']);

    for (const nome of doAmbiente) {
      expect(REGRAS[nome].ambiente, nome).toBe('workspaceId');
      expect(REGRAS[nome].auditar, nome).toContain('workspaceId');
    }
  });

  it('toda tabela com company_id é filtrada pela companhia e audita de qual ela é', () => {
    const daCompanhia = nomes.filter((nome) => 'companyId' in colunasDe(nome));
    expect(daCompanhia).toEqual(['companyMembers', 'workspaces']);

    for (const nome of daCompanhia) {
      expect(REGRAS[nome].companhia, nome).toBe('companyId');
      expect(REGRAS[nome].auditar, nome).toContain('companyId');
    }
  });

  // Aberta pela companhia, a tabela mostraria os dados de um ambiente inativo.
  it('tabela do ambiente não é alcançada pela companhia', () => {
    const doAmbiente = nomes.filter((nome) => 'workspaceId' in colunasDe(nome));
    expect(doAmbiente.filter((nome) => REGRAS[nome].companhia)).toEqual([]);
  });

  // Exceção nova só entra aqui de propósito, à vista de quem revisa.
  it('nenhuma coluna de segredo ou dado pessoal é auditada, só o nome da companhia e do ambiente', () => {
    const suspeitas = nomes.flatMap((nome) =>
      REGRAS[nome].auditar
        .map((parte) => `${getTableName(tabelas[nome] as PgTable)}.${colunasDe(nome)[parte].name}`)
        .filter((coluna) =>
          /\.(?=.*(hash|token|secret|senha|password|credential|code|session|mail|nome|browser|telefone|documento))/.test(coluna),
        ),
    );

    expect(suspeitas).toEqual(['companies.nome', 'workspaces.nome']);
  });
});
