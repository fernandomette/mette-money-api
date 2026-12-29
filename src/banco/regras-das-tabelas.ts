// O que o repositório precisa saber de cada tabela. Tabela nova só compila com uma entrada aqui.

import type { Identidade } from '../autenticacao.ts';
import type * as tabelas from './tabelas.ts';

/** Os históricos ficam de fora: só recebem inclusão, e quem grava é o próprio repositório. */
export type NomeDaTabela = Exclude<keyof typeof tabelas, 'privado' | 'auditLogs' | 'securityEvents'>;
export type Linha<N extends NomeDaTabela> = (typeof tabelas)[N]['$inferSelect'];
export type Coluna<N extends NomeDaTabela> = keyof Linha<N> & string;

interface Regra<N extends NomeDaTabela> {
  /** Chave primária, na ordem em que aparece em `audit_logs.entidade_id`. */
  chave: Coluna<N>[];
  /**
   * Colunas cujo valor pode ir para a auditoria. A lista é do que pode, não do que é proibido: coluna
   * nova fica de fora até alguém incluí-la. Nunca segredo, hash nem dado pessoal (nome da pessoa,
   * e-mail, aparelho, navegador): o que entra em `audit_logs` não sai mais.
   */
  auditar: Coluna<N>[];
  /** Coluna que diz de qual ambiente é a linha. Sem ela, a tabela não é alcançada por um ambiente. */
  ambiente?: Coluna<N>;
  /** O que faz a linha ser da pessoa. Sem isto, a tabela não é alcançada fora de um ambiente. */
  pessoa?: (quem: Identidade) => Partial<Linha<N>>;
}

export const REGRAS: { [N in NomeDaTabela]: Regra<N> } = {
  profiles: {
    chave: ['authUserId'],
    auditar: ['status'],
    pessoa: ({ usuarioId }) => ({ authUserId: usuarioId }),
  },
  // `is_admin` só muda por acesso administrativo ao banco: nenhuma rota chega aqui.
  userPrivileges: { chave: ['authUserId'], auditar: ['isAdmin'] },
  workspaces: {
    chave: ['id'],
    auditar: ['nome', 'tipo', 'ownerId', 'baseCurrency', 'timezone', 'status'],
    ambiente: 'id',
  },
  workspaceMembers: {
    chave: ['workspaceId', 'userId'],
    auditar: ['workspaceId', 'userId', 'role', 'status'],
    ambiente: 'workspaceId',
  },
  workspaceInvitations: {
    chave: ['id'],
    auditar: ['workspaceId', 'role', 'expiresAt', 'status'],
    ambiente: 'workspaceId',
    // E-mail não confirmado vira `null`, que nenhuma linha tem: não prova que o convite é da pessoa.
    pessoa: ({ emailConfirmado }) => ({ email: emailConfirmado as string }),
  },
  workspaceCreationGrants: {
    chave: ['id'],
    auditar: ['userId', 'expiresAt', 'consumedAt', 'revokedAt'],
  },
  userDevices: {
    chave: ['id'],
    auditar: ['userId', 'tipo', 'verifiedAt', 'revokedAt'],
    pessoa: ({ usuarioId }) => ({ userId: usuarioId }),
  },
  deviceSessions: {
    chave: ['id'],
    auditar: ['userId', 'deviceId', 'expiresAt', 'revokedAt'],
    pessoa: ({ usuarioId }) => ({ userId: usuarioId }),
  },
  securityChallenges: {
    chave: ['id'],
    auditar: ['userId', 'finalidade', 'expiresAt', 'tentativas', 'consumedAt'],
    pessoa: ({ usuarioId }) => ({ userId: usuarioId }),
  },
};
