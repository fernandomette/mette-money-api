// Quem pode usar o quê, agora. É o único lugar que faz esta conferência (D38): não repita estas
// condições em rota, regra ou consulta. Todas as datas são comparadas com o relógio do banco.

import { and, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Identity } from '../authentication.ts';
import type { Transaction } from './connection.ts';
import {
  companies,
  companyMembers,
  deviceSessions,
  profiles,
  userDevices,
  workspaceMembers,
  workspaces,
} from './tables.ts';

/** Papel da pessoa na companhia. */
export type Role = (typeof companyMembers.$inferSelect)['role'];

/** `undefined` para quem ainda está no cadastro ou teve o perfil apagado. */
export async function accountStatus(tx: Transaction, { userId }: Identity) {
  const [profile] = await tx
    .select({ status: profiles.status })
    .from(profiles)
    .where(and(eq(profiles.authUserId, userId), isNull(profiles.deletedAt)));
  return profile?.status;
}

/**
 * O login foi aprovado em um aparelho que ainda vale, e a conta está ativa? Usuário e sessão saem do
 * mesmo token e são conferidos juntos.
 */
export async function isSessionApproved(tx: Transaction, { userId, sessionId }: Identity) {
  const rows = await tx
    .select({ id: deviceSessions.id })
    .from(deviceSessions)
    .innerJoin(
      userDevices,
      and(eq(userDevices.id, deviceSessions.deviceId), eq(userDevices.userId, deviceSessions.userId)),
    )
    .innerJoin(profiles, eq(profiles.authUserId, deviceSessions.userId))
    .where(
      and(
        eq(deviceSessions.userId, userId),
        eq(deviceSessions.sessionId, sessionId),
        isNull(deviceSessions.revokedAt),
        isNull(deviceSessions.deletedAt),
        gt(deviceSessions.expiresAt, sql`now()`),
        isNotNull(userDevices.verifiedAt),
        isNull(userDevices.revokedAt),
        isNull(userDevices.deletedAt),
        eq(profiles.status, 'active'),
        isNull(profiles.deletedAt),
      ),
    );
  return rows.length > 0;
}

/**
 * Companhias ativas em que a pessoa tem vínculo ativo, com o papel dela em cada uma. Só vale depois de
 * `isSessionApproved`. O Master não entra: ele só alcança a companhia em que também participa.
 */
export function allowedCompanies(tx: Transaction, { userId }: Identity, companyId?: string) {
  return tx
    .select({ id: companies.id, name: companies.name, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(
      and(
        companyMembership(userId),
        companyId === undefined ? undefined : eq(companies.id, companyId),
      ),
    );
}

/**
 * Ambientes ativos que a pessoa pode usar: administrador, todos os da companhia; membro, só os liberados
 * para ele em `workspace_members`. Só vale depois de `isSessionApproved`.
 */
export function allowedWorkspaces(tx: Transaction, { userId }: Identity, workspaceId?: string) {
  return tx
    .select({
      id: workspaces.id,
      name: workspaces.name,
      companyId: workspaces.companyId,
      role: companyMembers.role,
    })
    .from(workspaces)
    .innerJoin(companies, eq(companies.id, workspaces.companyId))
    .innerJoin(companyMembers, eq(companyMembers.companyId, companies.id))
    .leftJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, companyMembers.userId),
        eq(workspaceMembers.status, 'active'),
        isNull(workspaceMembers.deletedAt),
      ),
    )
    .where(
      and(
        companyMembership(userId),
        workspaceId === undefined ? undefined : eq(workspaces.id, workspaceId),
        eq(workspaces.status, 'active'),
        isNull(workspaces.deletedAt),
        or(eq(companyMembers.role, 'company_admin'), isNotNull(workspaceMembers.userId)),
      ),
    );
}

/** Vínculo e companhia ativos e não apagados. */
const companyMembership = (userId: string) =>
  and(
    eq(companyMembers.userId, userId),
    eq(companyMembers.status, 'active'),
    isNull(companyMembers.deletedAt),
    eq(companies.status, 'active'),
    isNull(companies.deletedAt),
  );

/** A companhia do ambiente, se os dois estiverem ativos. */
export async function companyOfActiveWorkspace(tx: Transaction, workspaceId: string) {
  const [workspace] = await tx
    .select({ companyId: companies.id })
    .from(workspaces)
    .innerJoin(companies, eq(companies.id, workspaces.companyId))
    .where(
      and(
        eq(workspaces.id, workspaceId),
        eq(workspaces.status, 'active'),
        isNull(workspaces.deletedAt),
        eq(companies.status, 'active'),
        isNull(companies.deletedAt),
      ),
    );
  return workspace?.companyId;
}
