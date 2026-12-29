// Quem pode usar o quê, agora. É o único lugar que faz esta conferência (D38): não repita estas
// condições em rota, regra ou consulta. Todas as datas são comparadas com o relógio do banco.

import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Identidade } from '../autenticacao.ts';
import type { Transacao } from './conexao.ts';
import { deviceSessions, profiles, userDevices, workspaceMembers, workspaces } from './tabelas.ts';

export type Papel = (typeof workspaceMembers.$inferSelect)['role'];

/** `undefined` para quem ainda está no cadastro ou teve o perfil apagado. */
export async function situacaoDaConta(tx: Transacao, { usuarioId }: Identidade) {
  const [perfil] = await tx
    .select({ status: profiles.status })
    .from(profiles)
    .where(and(eq(profiles.authUserId, usuarioId), isNull(profiles.deletedAt)));
  return perfil?.status;
}

/**
 * O login foi aprovado em um aparelho que ainda vale, e a conta está ativa? Usuário e sessão saem do
 * mesmo token e são conferidos juntos.
 */
export async function sessaoAprovada(tx: Transacao, { usuarioId, sessaoId }: Identidade) {
  const linhas = await tx
    .select({ id: deviceSessions.id })
    .from(deviceSessions)
    .innerJoin(
      userDevices,
      and(eq(userDevices.id, deviceSessions.deviceId), eq(userDevices.userId, deviceSessions.userId)),
    )
    .innerJoin(profiles, eq(profiles.authUserId, deviceSessions.userId))
    .where(
      and(
        eq(deviceSessions.userId, usuarioId),
        eq(deviceSessions.sessionId, sessaoId),
        isNull(deviceSessions.revokedAt),
        isNull(deviceSessions.deletedAt),
        gt(deviceSessions.expiresAt, sql`now()`),
        isNotNull(userDevices.verifiedAt),
        isNull(userDevices.revokedAt),
        isNull(userDevices.deletedAt),
        eq(profiles.status, 'ativo'),
        isNull(profiles.deletedAt),
      ),
    );
  return linhas.length > 0;
}

/**
 * Ambientes ativos em que a pessoa tem vínculo ativo. Só vale depois de `sessaoAprovada`. O Master não
 * entra: ele só vê dados do ambiente em que também é membro.
 */
export function ambientesLiberados(tx: Transacao, { usuarioId }: Identidade, ambienteId?: string) {
  return tx
    .select({ id: workspaces.id, nome: workspaces.nome, papel: workspaceMembers.role })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(
        eq(workspaceMembers.userId, usuarioId),
        ambienteId === undefined ? undefined : eq(workspaces.id, ambienteId),
        eq(workspaceMembers.status, 'ativo'),
        isNull(workspaceMembers.deletedAt),
        eq(workspaces.status, 'ativo'),
        isNull(workspaces.deletedAt),
      ),
    );
}

export async function ambienteAtivo(tx: Transacao, ambienteId: string) {
  const linhas = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(
      and(
        eq(workspaces.id, ambienteId),
        eq(workspaces.status, 'ativo'),
        isNull(workspaces.deletedAt),
      ),
    );
  return linhas.length > 0;
}
