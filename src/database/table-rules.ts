// O que o repositório precisa saber de cada tabela. Tabela nova só compila com uma entrada aqui.

import type { Actor } from '../authentication.ts';
import type * as tables from './tables.ts';

/** Os históricos ficam de fora: só recebem inclusão, e quem grava é o próprio repositório. */
export type TableName = Exclude<keyof typeof tables, 'privateSchema' | 'auditLogs' | 'securityEvents'>;
export type Row<N extends TableName> = (typeof tables)[N]['$inferSelect'];
export type Column<N extends TableName> = keyof Row<N> & string;

interface TableRule<N extends TableName> {
  /** Chave primária, na ordem em que aparece em `audit_logs.entity_id`. */
  key: Column<N>[];
  /**
   * Colunas cujo valor pode ir para a auditoria. A lista é do que pode, não do que é proibido: coluna
   * nova fica de fora até alguém incluí-la. Nunca segredo, hash nem dado pessoal (nome da pessoa,
   * e-mail, aparelho, navegador): o que entra em `audit_logs` não sai mais.
   */
  audited: Column<N>[];
  /** Coluna que diz de qual ambiente é a linha. Sem ela, a tabela não é alcançada por um ambiente. */
  workspace?: Column<N>;
  /** O mesmo para a companhia, que só o administrador dela abre. */
  company?: Column<N>;
  /** O Super Admin Master alcança todas as linhas. Nunca em tabela com dado de uma companhia (D36). */
  master?: true;
  /** O que faz a linha ser da pessoa. Sem isto, só por um ambiente, companhia ou pelo Super Admin Master. */
  person?: (actor: Actor) => Partial<Row<N>>;
}

export const TABLE_RULES: { [N in TableName]: TableRule<N> } = {
  // Quem ainda não tem login ou não confirmou o e-mail chega aqui com `null`. A coluna é obrigatória em
  // todas estas tabelas, então `null` não alcança nenhuma linha.
  profiles: {
    key: ['authUserId'],
    audited: ['status'],
    person: ({ userId }) => ({ authUserId: userId as string }),
  },
  // `is_master` só muda por acesso administrativo ao banco: nenhuma rota chega aqui.
  userPrivileges: { key: ['authUserId'], audited: ['isMaster'] },
  companies: { key: ['id'], audited: ['name', 'status'], company: 'id' },
  companyMembers: {
    key: ['companyId', 'userId'],
    audited: ['companyId', 'userId', 'role', 'status'],
    company: 'companyId',
  },
  workspaces: {
    key: ['id'],
    audited: ['companyId', 'name', 'type', 'baseCurrency', 'timezone', 'status', 'deactivatedBy'],
    workspace: 'id',
    company: 'companyId',
  },
  workspaceMembers: {
    key: ['workspaceId', 'userId'],
    audited: ['workspaceId', 'userId', 'status'],
    workspace: 'workspaceId',
  },
  companyInvitations: {
    key: ['id'],
    audited: ['companyId', 'role', 'workspaceIds', 'expiresAt', 'status'],
    company: 'companyId',
    person: ({ confirmedEmail }) => ({ email: confirmedEmail as string }),
  },
  companyCreationGrants: {
    key: ['id'],
    audited: ['expiresAt', 'status'],
    master: true,
    person: ({ confirmedEmail }) => ({ email: confirmedEmail as string }),
  },
  userDevices: {
    key: ['id'],
    audited: ['userId', 'type', 'verifiedAt', 'revokedAt'],
    person: ({ userId }) => ({ userId: userId as string }),
  },
  deviceSessions: {
    key: ['id'],
    audited: ['userId', 'deviceId', 'expiresAt', 'revokedAt'],
    person: ({ userId }) => ({ userId: userId as string }),
  },
  securityChallenges: {
    key: ['id'],
    audited: ['userId', 'purpose', 'expiresAt', 'attempts', 'consumedAt'],
    person: ({ userId }) => ({ userId: userId as string }),
  },
};
