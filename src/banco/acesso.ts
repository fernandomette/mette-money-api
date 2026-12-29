// Quem pode usar o quê, agora. É o único lugar que faz esta conferência (D38): não repita estas
// condições em rota, regra ou consulta. Todas as datas são comparadas com o relógio do banco.

import { and, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Identidade } from '../autenticacao.ts';
import type { Transacao } from './conexao.ts';
import {
  companies,
  companyMembers,
  deviceSessions,
  profiles,
  userDevices,
  userPrivileges,
  workspaceMembers,
  workspaces,
} from './tabelas.ts';

/** Papel da pessoa na companhia. */
export type Papel = (typeof companyMembers.$inferSelect)['role'];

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
 * Companhias ativas em que a pessoa tem vínculo ativo, com o papel dela em cada uma. Só vale depois de
 * `sessaoAprovada`. O Master não entra: ele só alcança a companhia em que também participa.
 */
export function companhiasLiberadas(tx: Transacao, { usuarioId }: Identidade, companhiaId?: string) {
  return tx
    .select({ id: companies.id, nome: companies.nome, papel: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(
      and(
        vinculoComACompanhia(usuarioId),
        companhiaId === undefined ? undefined : eq(companies.id, companhiaId),
      ),
    );
}

/**
 * Ambientes ativos que a pessoa pode usar: administrador, todos os da companhia; membro, só os liberados
 * para ele em `workspace_members`. Só vale depois de `sessaoAprovada`.
 */
export function ambientesLiberados(tx: Transacao, { usuarioId }: Identidade, ambienteId?: string) {
  return tx
    .select({
      id: workspaces.id,
      nome: workspaces.nome,
      companhiaId: workspaces.companyId,
      papel: companyMembers.role,
    })
    .from(workspaces)
    .innerJoin(companies, eq(companies.id, workspaces.companyId))
    .innerJoin(companyMembers, eq(companyMembers.companyId, companies.id))
    .leftJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, companyMembers.userId),
        eq(workspaceMembers.status, 'ativo'),
        isNull(workspaceMembers.deletedAt),
      ),
    )
    .where(
      and(
        vinculoComACompanhia(usuarioId),
        ambienteId === undefined ? undefined : eq(workspaces.id, ambienteId),
        eq(workspaces.status, 'ativo'),
        isNull(workspaces.deletedAt),
        or(eq(companyMembers.role, 'administrador'), isNotNull(workspaceMembers.userId)),
      ),
    );
}

/** Vínculo e companhia ativos e não apagados. */
const vinculoComACompanhia = (usuarioId: string) =>
  and(
    eq(companyMembers.userId, usuarioId),
    eq(companyMembers.status, 'ativo'),
    isNull(companyMembers.deletedAt),
    eq(companies.status, 'ativo'),
    isNull(companies.deletedAt),
  );

/** A companhia do ambiente, se os dois estiverem ativos. */
export async function companhiaDoAmbienteAtivo(tx: Transacao, ambienteId: string) {
  const [ambiente] = await tx
    .select({ companhiaId: companies.id })
    .from(workspaces)
    .innerJoin(companies, eq(companies.id, workspaces.companyId))
    .where(
      and(
        eq(workspaces.id, ambienteId),
        eq(workspaces.status, 'ativo'),
        isNull(workspaces.deletedAt),
        eq(companies.status, 'ativo'),
        isNull(companies.deletedAt),
      ),
    );
  return ambiente?.companhiaId;
}

/** Ser Master não libera nada aqui: serve para recusar o que ele não pode fazer. */
export async function ehMaster(tx: Transacao, { usuarioId }: Identidade) {
  const linhas = await tx
    .select({ id: userPrivileges.authUserId })
    .from(userPrivileges)
    .where(
      and(
        eq(userPrivileges.authUserId, usuarioId),
        eq(userPrivileges.isAdmin, true),
        isNull(userPrivileges.deletedAt),
      ),
    );
  return linhas.length > 0;
}
