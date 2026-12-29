// O que o repositório precisa saber de cada tabela. Tabela nova só compila com uma entrada aqui.

import type { Identity } from '../authentication.ts';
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
  /** O que faz a linha ser da pessoa. Sem isto, só por um ambiente ou companhia. */
  person?: (actor: Identity) => Partial<Row<N>>;
}

export const TABLE_RULES: { [N in TableName]: TableRule<N> } = {
  profiles: {
    key: ['authUserId'],
    audited: ['status'],
    person: ({ userId }) => ({ authUserId: userId }),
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
    audited: ['companyId', 'name', 'type', 'ownerId', 'baseCurrency', 'timezone', 'status', 'deactivatedBy'],
    workspace: 'id',
    company: 'companyId',
  },
  workspaceMembers: {
    key: ['workspaceId', 'userId'],
    audited: ['workspaceId', 'userId', 'role', 'status'],
    workspace: 'workspaceId',
  },
  workspaceInvitations: {
    key: ['id'],
    audited: ['workspaceId', 'role', 'expiresAt', 'status'],
    workspace: 'workspaceId',
    // E-mail não confirmado vira `null`, que nenhuma linha tem: não prova que o convite é da pessoa.
    person: ({ confirmedEmail }) => ({ email: confirmedEmail as string }),
  },
  workspaceCreationGrants: {
    key: ['id'],
    audited: ['userId', 'expiresAt', 'consumedAt', 'revokedAt'],
  },
  userDevices: {
    key: ['id'],
    audited: ['userId', 'type', 'verifiedAt', 'revokedAt'],
    person: ({ userId }) => ({ userId }),
  },
  deviceSessions: {
    key: ['id'],
    audited: ['userId', 'deviceId', 'expiresAt', 'revokedAt'],
    person: ({ userId }) => ({ userId }),
  },
  securityChallenges: {
    key: ['id'],
    audited: ['userId', 'purpose', 'expiresAt', 'attempts', 'consumedAt'],
    person: ({ userId }) => ({ userId }),
  },
};
