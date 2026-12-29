// O único caminho até o banco (D38). Rotas e regras recebem um `Repository` e nunca a transação: por
// isso nenhuma consulta escapa do filtro, e nenhuma gravação fica sem autor nem auditoria.

import { and, eq, getTableName, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Identity } from '../authentication.ts';
import { readConfig } from '../config.ts';
import { ApiError } from '../http/errors.ts';
import {
  allowedWorkspaces,
  companyOfActiveWorkspace,
  allowedCompanies,
  type Role,
  isSessionApproved,
  accountStatus,
} from './access.ts';
import { type Database, createDatabase, type Transaction } from './connection.ts';
import { type Column, type Row, type TableName, TABLE_RULES } from './table-rules.ts';
import * as tables from './tables.ts';

export type { Role };

/** A hora do banco, para gravar em uma coluna de data. */
export const NOW = sql`now()`;

type ControlColumn =
  | 'createdAt'
  | 'updatedAt'
  | 'deletedAt'
  | 'createdBy'
  | 'updatedBy'
  | 'deletedBy';
const CONTROL_COLUMNS: string[] = [
  'createdAt',
  'updatedAt',
  'deletedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
] satisfies ControlColumn[];

/** Sem o ambiente e a companhia: eles vêm do que está aberto. */
type NewRow<N extends TableName> = Omit<
  (typeof tables)[N]['$inferInsert'],
  ControlColumn | 'workspaceId' | 'companyId'
>;
/** Coluna de data também aceita `NOW`. */
type RowChanges<N extends TableName> = {
  [C in Exclude<keyof Row<N>, ControlColumn>]?: Row<N>[C] | (Date extends Row<N>[C] ? SQL : never);
};
/** Só igualdade. `null` procura a coluna vazia. */
type Filter<N extends TableName> = Partial<Row<N>>;

/** O que está aberto: um ambiente ou uma companhia inteira. Sem isto, só o que é da própria pessoa. */
interface Context {
  type: 'workspace' | 'company';
  id: string;
  role?: Role;
}

export class Repository {
  readonly #tx: Transaction;
  readonly #actor: Identity;
  readonly #canWrite: boolean;
  readonly #context: Context | undefined;

  constructor(tx: Transaction, actor: Identity, canWrite: boolean, context?: Context) {
    this.#tx = tx;
    this.#actor = actor;
    this.#canWrite = canWrite;
    this.#context = context;
  }

  /** Quem está agindo, segundo o login conferido. */
  get userId() {
    return this.#actor.userId;
  }

  /** Recusa quem não tem um destes papéis na companhia do que está aberto. */
  requireRole(...roles: Role[]) {
    if (!this.#context?.role || !roles.includes(this.#context.role)) throw forbidden();
  }

  /** Lista "minhas companhias", com o papel em cada uma. Vazia enquanto o aparelho não for aprovado. */
  async myCompanies() {
    if (!(await isSessionApproved(this.#tx, this.#actor))) return [];
    return allowedCompanies(this.#tx, this.#actor);
  }

  /** Lista "meus ambientes", de todas as companhias. Vazia enquanto o aparelho não for aprovado. */
  async myWorkspaces() {
    if (!(await isSessionApproved(this.#tx, this.#actor))) return [];
    return allowedWorkspaces(this.#tx, this.#actor);
  }

  /**
   * Linhas não apagadas do ambiente ou da companhia que está aberta ou, sem isso, da própria pessoa.
   * `lock` segura as linhas até o fim da transação: use antes de decidir com base no que leu.
   */
  async read<N extends TableName, C extends Column<N>>(
    name: N,
    columns: C[],
    filter: Filter<N> = {},
    { lock = false } = {},
  ): Promise<Pick<Row<N>, C>[]> {
    const query = this.#tx
      .select(pickColumns(name, columns))
      .from(table(name))
      .where(this.#scope(name, filter));
    return (await (lock ? query.for('update') : query)) as Pick<Row<N>, C>[];
  }

  /**
   * Cria uma linha no ambiente ou na companhia que está aberta, e devolve a chave dela. A quem a linha
   * pertence vem do contexto, nunca dos valores.
   */
  async create<N extends TableName>(name: N, values: NewRow<N>): Promise<Partial<Row<N>>> {
    this.#requireWriteAccess();
    rejectControlColumns(values);
    const { key, audited, workspace, company } = TABLE_RULES[name];
    const owner = this.#context && TABLE_RULES[name][this.#context.type];
    if (!this.#context || !owner) {
      throw new Error(`${name}: só se cria linha dentro de um ambiente ou companhia.`);
    }
    if ([workspace, company].some((field) => field && field in values)) {
      throw new Error(`${name}: o ambiente e a companhia vêm do contexto.`);
    }
    const [created] = await this.#tx
      .insert(table(name))
      .values({
        ...values,
        [owner]: this.#context.id,
        createdBy: this.#actor.userId,
        updatedBy: this.#actor.userId,
      })
      .returning(pickColumns(name, [...key, ...audited]));
    await this.#record(name, 'create', created);
    return Object.fromEntries(key.map((field) => [field, created[field]])) as Partial<Row<N>>;
  }

  /**
   * Altera as linhas alcançadas pelo filtro e devolve quantas foram. A chave, o ambiente e a companhia
   * não mudam.
   */
  async update<N extends TableName>(name: N, values: RowChanges<N>, filter: Filter<N>) {
    rejectControlColumns(values);
    const { key, workspace, company } = TABLE_RULES[name];
    const fixedFields: (string | undefined)[] = [...key, workspace, company];
    const fixedField = Object.keys(values).find((field) => fixedFields.includes(field));
    if (fixedField) throw new Error(`${name}: ${fixedField} não muda depois de criada.`);
    return this.#write(name, 'update', values, filter);
  }

  /** Exclusão lógica (D35): a linha some das consultas e não volta por aqui. */
  async delete<N extends TableName>(name: N, filter: Filter<N>) {
    const values = { deletedAt: NOW, deletedBy: this.#actor.userId };
    return this.#write(name, 'delete', values, filter);
  }

  /**
   * Abre o ambiente e a companhia de um convite que esta pessoa acabou de aceitar, para criar os vínculos
   * dela. O convite é conferido aqui, no banco: `undefined` se ele não for dela, não estiver aceito ou se
   * o ambiente ou a companhia não estiverem ativos.
   */
  async openFromInvitation(invitationId: string) {
    const [invitation] = await this.read('workspaceInvitations', ['workspaceId'], {
      id: invitationId,
      status: 'accepted',
    });
    const companyId = invitation && (await companyOfActiveWorkspace(this.#tx, invitation.workspaceId));
    if (!companyId) return undefined;
    const open = (type: Context['type'], id: string) =>
      new Repository(this.#tx, this.#actor, this.#canWrite, { type, id });
    return {
      workspace: open('workspace', invitation.workspaceId),
      company: open('company', companyId),
    };
  }

  #requireWriteAccess() {
    if (!this.#canWrite) throw sessionNotApproved();
  }

  /** O filtro pedido, mais o que esta pessoa alcança, menos o que foi apagado. */
  #scope<N extends TableName>(name: N, filter: Filter<N>): SQL {
    let scope: object | undefined;
    if (this.#context) {
      const owner = TABLE_RULES[name][this.#context.type];
      scope = owner && { [owner]: this.#context.id };
    } else {
      scope = TABLE_RULES[name].person?.(this.#actor);
    }
    if (!scope) throw new Error(`${name} não pode ser alcançada deste contexto.`);
    return and(
      ...equalities(name, scope),
      ...equalities(name, filter),
      isNull(column(name, 'deletedAt')),
    )!;
  }

  async #write(
    name: TableName,
    action: 'update' | 'delete',
    values: object,
    filter: object,
  ): Promise<number> {
    this.#requireWriteAccess();
    const { key, audited } = TABLE_RULES[name] as { key: string[]; audited: string[] };
    const columns = pickColumns(name, [...key, ...audited, ...Object.keys(values)]);
    // Trava antes de comparar: o "antes" da auditoria é o que esta alteração de fato mudou.
    const rows = await this.#tx
      .select(columns)
      .from(table(name))
      .where(this.#scope(name, filter))
      .for('update');
    for (const before of rows) {
      const [after] = await this.#tx
        .update(table(name))
        .set({ ...values, updatedBy: this.#actor.userId })
        .where(and(...key.map((field) => eq(column(name, field), before[field]))))
        .returning(columns);
      await this.#record(name, action, after, before);
    }
    return rows.length;
  }

  /** Na mesma transação da mudança: ou entram as duas, ou nenhuma. */
  async #record(
    name: TableName,
    action: 'create' | 'update' | 'delete',
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ) {
    const { key, audited } = TABLE_RULES[name] as { key: string[]; audited: string[] };
    const columnName = (field: string) => column(name, field).name;
    const allowedValues = (row: Record<string, unknown>) =>
      Object.fromEntries(audited.map((field) => [columnName(field), toText(row[field])]));

    await this.#tx.insert(tables.auditLogs).values({
      actorId: this.#actor.userId,
      dbRole: sql`session_user`,
      entity: getTableName(table(name)),
      entityId: key.map((field) => String(after[field])).join('/'),
      action,
      fields:
        before &&
        Object.keys(after)
          .filter((field) => toText(before[field]) !== toText(after[field]))
          .map(columnName)
          .sort(),
      before: before && allowedValues(before),
      after: allowedValues(after),
      requestId: this.#actor.requestId,
    });
  }
}

/** Data e hash viram texto, para comparar e para caber no JSON. */
function toText(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('hex');
  if (typeof value === 'bigint') return value.toString();
  return value;
}

const table = (name: TableName) => tables[name] as PgTable;

function column(name: TableName, field: string) {
  const found = (tables[name] as unknown as Record<string, PgColumn>)[field];
  if (!found) throw new Error(`${name} não tem a coluna ${field}.`);
  return found;
}

const pickColumns = (name: TableName, columns: string[]) =>
  Object.fromEntries(columns.map((field) => [field, column(name, field)]));

function equalities(name: TableName, filter: object) {
  return Object.entries(filter).map(([field, value]) => {
    // Um valor que faltou não pode virar "sem filtro".
    if (value === undefined) throw new Error(`${name}: filtro ${field} sem valor.`);
    return value === null ? isNull(column(name, field)) : eq(column(name, field), value);
  });
}

/** O tipo já impede; isto cobre valor montado com `as` ou vindo de fora. */
function rejectControlColumns(values: object) {
  const forbiddenField = Object.keys(values).find((field) => CONTROL_COLUMNS.includes(field));
  if (forbiddenField) throw new Error(`${forbiddenField} é preenchida pelo repositório.`);
}

const forbidden = () =>
  new ApiError(403, 'forbidden', 'Você não tem permissão para fazer isso.');

const sessionNotApproved = () =>
  new ApiError(403, 'session_not_approved', 'Confirme este aparelho para continuar.');

// ---------------------------------------------------------------------------
// Entradas: as rotas começam por uma destas três
// ---------------------------------------------------------------------------

let database: Database | undefined;

/** Uma conexão por processo, aberta só quando a primeira rota precisa dela. */
const backendDatabase = () => (database ??= createDatabase(readConfig().DATABASE_URL));

interface Options {
  /** Só para o que acontece antes de o aparelho ser aprovado, como aceitar convite e sair da conta. */
  writeWithoutDevice?: boolean;
  /** Só para sair da conta: quem foi inativado também precisa conseguir. */
  allowInactiveAccount?: boolean;
  connection?: Database;
}

/**
 * Abre a transação em nome da pessoa: alcança só o que é dela. Lê sem aparelho aprovado, porque o
 * cadastro e a aprovação do aparelho dependem disso, mas só grava com ele. Se algo falhar, tudo é
 * desfeito.
 *
 * Conta inativa para aqui, mesmo com login ainda válido: 403 `inactive_account`, e o app deve encerrar a
 * sessão. Sem perfil, segue: é quem ainda está no cadastro.
 */
export function asUser<T>(
  actor: Identity,
  operation: (repository: Repository) => Promise<T>,
  { writeWithoutDevice = false, allowInactiveAccount = false, connection }: Options = {},
): Promise<T> {
  return (connection ?? backendDatabase()).transaction(async (tx) => {
    if (!allowInactiveAccount) await rejectInactiveAccount(tx, actor);
    const canWrite = writeWithoutDevice || (await isSessionApproved(tx, actor));
    return operation(new Repository(tx, actor, canWrite));
  });
}

/**
 * Abre a transação dentro de um ambiente: alcança só as linhas dele. O `workspaceId` pode vir do pedido,
 * porque só vale depois de conferido. Ambiente de outra pessoa responde igual a um que não existe.
 */
export function inWorkspace<T>(
  actor: Identity,
  workspaceId: string,
  operation: (repository: Repository) => Promise<T>,
  connection?: Database,
): Promise<T> {
  return (connection ?? backendDatabase()).transaction(async (tx) => {
    await requireAccess(tx, actor);
    const [workspace] = await allowedWorkspaces(tx, actor, workspaceId);
    if (!workspace) throw new ApiError(404, 'workspace_not_found', 'Ambiente não encontrado.');
    return operation(new Repository(tx, actor, true, { ...workspace, type: 'workspace' }));
  });
}

/**
 * Abre a transação dentro de uma companhia, só para quem é administrador dela: alcança todos os ambientes,
 * inclusive os inativos, e todas as pessoas, mas nenhum dado financeiro, que é sempre do ambiente. O
 * membro usa `myCompanies` e `myWorkspaces`. Companhia de outra pessoa responde igual a uma que não
 * existe.
 */
export function inCompany<T>(
  actor: Identity,
  companyId: string,
  operation: (repository: Repository) => Promise<T>,
  connection?: Database,
): Promise<T> {
  return (connection ?? backendDatabase()).transaction(async (tx) => {
    await requireAccess(tx, actor);
    const [company] = await allowedCompanies(tx, actor, companyId);
    if (!company) {
      throw new ApiError(404, 'company_not_found', 'Companhia não encontrada.');
    }
    if (company.role !== 'company_admin') throw forbidden();
    return operation(new Repository(tx, actor, true, { ...company, type: 'company' }));
  });
}

async function requireAccess(tx: Transaction, actor: Identity) {
  await rejectInactiveAccount(tx, actor);
  if (!(await isSessionApproved(tx, actor))) throw sessionNotApproved();
}

async function rejectInactiveAccount(tx: Transaction, actor: Identity) {
  if ((await accountStatus(tx, actor)) === 'inactive') {
    throw new ApiError(403, 'inactive_account', 'Sua conta está inativa. Fale com a administração.');
  }
}
