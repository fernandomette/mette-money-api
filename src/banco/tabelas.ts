// Descrição das tabelas em TypeScript (decisão D34). Para mudar uma tabela: altere aqui, rode
// `npm run db:generate -- --name <nome>` e revise o SQL gerado antes de aplicar.
//
// O teste tests/integracao/tabelas.test.ts compara este arquivo com o banco. O que o Drizzle não
// descreve (gatilhos, permissões, funções e chave conferida no fim da transação) fica nas migrations.
//
// Os motivos de cada regra estão comentados nas migrations dos cards #2, #3 e #4.

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Usuário do banco usado pelo backend (D33). Criado em migration, por isso `existing`. */
export const appBackend = pgRole('app_backend').existing();

export const privado = pgSchema('private');

// Tabelas do Supabase Auth, só como alvo de chave estrangeira. Sem `export`, o Drizzle Kit não
// tenta criá-las.
const auth = pgSchema('auth');
const authUsers = auth.table('users', { id: uuid().primaryKey() });
const authSessions = auth.table('sessions', { id: uuid().primaryKey() });

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instante = (nome: string) => timestamp(nome, { withTimezone: true });

const criacao = { createdAt: instante('created_at').notNull().defaultNow() };
// `updated_at` é preenchido pelo gatilho `set_updated_at`; o backend não o envia.
const datas = { ...criacao, updatedAt: instante('updated_at').notNull().defaultNow() };

// ---------------------------------------------------------------------------
// Card #2: identidade
// ---------------------------------------------------------------------------

export const profiles = pgTable(
  'profiles',
  {
    authUserId: uuid('auth_user_id').primaryKey(),
    nome: text().notNull(),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...datas,
  },
  (t) => [
    foreignKey({
      name: 'profiles_auth_user_id_fkey',
      columns: [t.authUserId],
      foreignColumns: [authUsers.id],
    }).onDelete('restrict'),
    check('profiles_nome_check', sql`btrim(nome) <> '' and char_length(nome) <= 120`),
    check('profiles_status_check', sql`status in ('ativo', 'inativo')`),
    // Mínimo do card #73. As regras entre ambientes são o card #5.
    pgPolicy('backend_le_o_proprio_perfil', {
      for: 'select',
      to: appBackend,
      using: sql`auth_user_id = (select auth.uid())`,
    }),
    pgPolicy('backend_altera_o_proprio_perfil_ativo', {
      for: 'update',
      to: appBackend,
      using: sql`auth_user_id = (select auth.uid()) and status = 'ativo'`,
      withCheck: sql`auth_user_id = (select auth.uid()) and status = 'ativo'`,
    }),
  ],
).enableRLS();

export const userPrivileges = privado
  .table(
    'user_privileges',
    {
      authUserId: uuid('auth_user_id').primaryKey(),
      isAdmin: boolean('is_admin').notNull().default(false),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'user_privileges_auth_user_id_fkey',
        columns: [t.authUserId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Card #3: ambientes, membros e convites
// ---------------------------------------------------------------------------

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    nome: text().notNull(),
    tipo: text({ enum: ['familiar'] }).notNull().default('familiar'),
    ownerId: uuid('owner_id').notNull(),
    // Com owner_id, aponta para o vínculo de proprietário em `workspace_members`. Essa chave,
    // `workspaces_owner_e_proprietario`, só é conferida no fim da transação, o que o Drizzle não
    // descreve: ela existe apenas na migration.
    ownerRole: text('owner_role').notNull().generatedAlwaysAs(sql`'proprietario'`),
    baseCurrency: text('base_currency', { enum: ['BRL', 'USD', 'EUR'] }).notNull().default('BRL'),
    timezone: text().notNull().default('America/Sao_Paulo'),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...datas,
  },
  (t) => [
    foreignKey({
      name: 'workspaces_owner_id_fkey',
      columns: [t.ownerId],
      foreignColumns: [profiles.authUserId],
    }).onDelete('restrict'),
    check('workspaces_nome_check', sql`btrim(nome) <> '' and char_length(nome) <= 120`),
    check('workspaces_tipo_check', sql`tipo in ('familiar')`),
    check('workspaces_base_currency_check', sql`base_currency in ('BRL', 'USD', 'EUR')`),
    check(
      'workspaces_timezone_check',
      sql`timezone ~ '^[A-Za-z_]+(/[A-Za-z_-]+)+$' and (timestamptz '2000-01-01 00:00:00+00' at time zone timezone) is not null`,
    ),
    check('workspaces_status_check', sql`status in ('ativo', 'inativo')`),
  ],
).enableRLS();

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text({ enum: ['membro', 'admin', 'proprietario'] }).notNull().default('membro'),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...datas,
  },
  (t) => [
    primaryKey({ name: 'workspace_members_pkey', columns: [t.workspaceId, t.userId] }),
    unique('workspace_members_workspace_id_user_id_role_key').on(t.workspaceId, t.userId, t.role),
    foreignKey({
      name: 'workspace_members_workspace_id_fkey',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'workspace_members_user_id_fkey',
      columns: [t.userId],
      foreignColumns: [profiles.authUserId],
    }).onDelete('restrict'),
    check('workspace_members_role_check', sql`role in ('membro', 'admin', 'proprietario')`),
    check('workspace_members_status_check', sql`status in ('ativo', 'inativo')`),
    check('proprietario_sempre_ativo', sql`role <> 'proprietario' or status = 'ativo'`),
    index('workspace_members_user_id_idx').on(t.userId),
    uniqueIndex('workspace_members_um_proprietario_idx')
      .on(t.workspaceId)
      .where(sql`role = 'proprietario'`),
  ],
).enableRLS();

const emailNormalizado = sql`email = lower(email) and email ~ '^[^\\s@]+@[^\\s@]+$'`;
const validadeDeAte7Dias = sql`expires_at > created_at and expires_at <= created_at + interval '168 hours'`;
const daquiA7Dias = sql`now() + interval '168 hours'`;

export const workspaceInvitations = privado
  .table(
    'workspace_invitations',
    {
      id: uuid().primaryKey().defaultRandom(),
      workspaceId: uuid('workspace_id').notNull(),
      email: text().notNull(),
      role: text({ enum: ['membro', 'admin'] }).notNull().default('membro'),
      tokenHash: bytea('token_hash').notNull().unique('workspace_invitations_token_hash_key'),
      expiresAt: instante('expires_at').notNull().default(daquiA7Dias),
      status: text({ enum: ['pendente', 'aceito', 'revogado'] }).notNull().default('pendente'),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'workspace_invitations_workspace_id_fkey',
        columns: [t.workspaceId],
        foreignColumns: [workspaces.id],
      }).onDelete('restrict'),
      check('workspace_invitations_email_check', emailNormalizado),
      check('workspace_invitations_role_check', sql`role in ('membro', 'admin')`),
      check('workspace_invitations_token_hash_check', sql`octet_length(token_hash) = 32`),
      check(
        'workspace_invitations_status_check',
        sql`status in ('pendente', 'aceito', 'revogado')`,
      ),
      check('validade_de_ate_7_dias', validadeDeAte7Dias),
      uniqueIndex('workspace_invitations_um_pendente_idx')
        .on(t.workspaceId, t.email)
        .where(sql`status = 'pendente'`),
    ],
  )
  .enableRLS();

export const workspaceCreationGrants = privado
  .table(
    'workspace_creation_grants',
    {
      id: uuid().primaryKey().defaultRandom(),
      email: text(),
      userId: uuid('user_id'),
      tokenHash: bytea('token_hash').notNull().unique('workspace_creation_grants_token_hash_key'),
      expiresAt: instante('expires_at').notNull().default(daquiA7Dias),
      consumedAt: instante('consumed_at'),
      revokedAt: instante('revoked_at'),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'workspace_creation_grants_user_id_fkey',
        columns: [t.userId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check('workspace_creation_grants_email_check', emailNormalizado),
      check('workspace_creation_grants_token_hash_check', sql`octet_length(token_hash) = 32`),
      check('um_destinatario', sql`num_nonnulls(email, user_id) = 1`),
      check('consumida_ou_revogada', sql`num_nonnulls(consumed_at, revoked_at) <= 1`),
      check('validade_de_ate_7_dias', validadeDeAte7Dias),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Card #4: dispositivos e segurança
// ---------------------------------------------------------------------------

export const userDevices = privado
  .table(
    'user_devices',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      nome: text().notNull(),
      tipo: text({ enum: ['celular', 'tablet', 'computador', 'outro'] }).notNull(),
      browser: text(),
      credentialHash: bytea('credential_hash')
        .notNull()
        .unique('user_devices_credential_hash_key'),
      verifiedAt: instante('verified_at'),
      revokedAt: instante('revoked_at'),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'user_devices_user_id_fkey',
        columns: [t.userId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      unique('user_devices_id_user_id_key').on(t.id, t.userId),
      check('user_devices_nome_check', sql`btrim(nome) <> '' and char_length(nome) <= 120`),
      check(
        'user_devices_tipo_check',
        sql`tipo in ('celular', 'tablet', 'computador', 'outro')`,
      ),
      check(
        'user_devices_browser_check',
        sql`btrim(browser) <> '' and char_length(browser) <= 120`,
      ),
      check('user_devices_credential_hash_check', sql`octet_length(credential_hash) = 32`),
      index('user_devices_user_id_idx').on(t.userId),
    ],
  )
  .enableRLS();

export const deviceSessions = privado
  .table(
    'device_sessions',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      deviceId: uuid('device_id').notNull(),
      sessionId: uuid('session_id').notNull(),
      expiresAt: instante('expires_at').notNull().default(sql`now() + interval '720 hours'`),
      revokedAt: instante('revoked_at'),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'device_sessions_session_id_fkey',
        columns: [t.sessionId],
        foreignColumns: [authSessions.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'sessao_do_dono_do_dispositivo',
        columns: [t.deviceId, t.userId],
        foreignColumns: [userDevices.id, userDevices.userId],
      }).onDelete('restrict'),
      check(
        'validade_de_ate_30_dias',
        sql`expires_at > created_at and expires_at <= created_at + interval '720 hours'`,
      ),
      uniqueIndex('device_sessions_uma_por_sessao_idx')
        .on(t.sessionId)
        .where(sql`revoked_at is null`),
      index('device_sessions_user_id_device_id_idx').on(t.userId, t.deviceId),
    ],
  )
  .enableRLS();

export const securityChallenges = privado
  .table(
    'security_challenges',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      finalidade: text({ enum: ['novo_dispositivo'] }).notNull(),
      codeHash: bytea('code_hash').notNull(),
      expiresAt: instante('expires_at').notNull(),
      tentativas: integer().notNull().default(0),
      consumedAt: instante('consumed_at'),
      ...datas,
    },
    (t) => [
      foreignKey({
        name: 'security_challenges_user_id_fkey',
        columns: [t.userId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check('security_challenges_finalidade_check', sql`finalidade in ('novo_dispositivo')`),
      check('security_challenges_code_hash_check', sql`octet_length(code_hash) = 32`),
      check('security_challenges_tentativas_check', sql`tentativas >= 0`),
      check('validade_no_futuro', sql`expires_at > created_at`),
      index('security_challenges_user_id_idx').on(t.userId),
    ],
  )
  .enableRLS();

export const securityEvents = privado
  .table(
    'security_events',
    {
      id: uuid().primaryKey().defaultRandom(),
      actorId: uuid('actor_id'),
      tipo: text({
        enum: [
          'codigo_enviado',
          'codigo_validado',
          'dispositivo_aprovado',
          'dispositivo_revogado',
          'sessao_revogada',
        ],
      }).notNull(),
      targetId: uuid('target_id'),
      resultado: text({ enum: ['sucesso', 'falha'] }).notNull(),
      ...criacao,
    },
    (t) => [
      foreignKey({
        name: 'security_events_actor_id_fkey',
        columns: [t.actorId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check(
        'tipo_conhecido',
        sql`tipo in ('codigo_enviado', 'codigo_validado', 'dispositivo_aprovado', 'dispositivo_revogado', 'sessao_revogada')`,
      ),
      check('security_events_resultado_check', sql`resultado in ('sucesso', 'falha')`),
      index('security_events_actor_id_created_at_idx').on(t.actorId, t.createdAt.desc().nullsFirst()),
    ],
  )
  .enableRLS();
