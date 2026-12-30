// Descrição das tabelas em TypeScript (decisão D34). Para mudar uma tabela: altere aqui, rode
// `npm run db:generate -- --name <nome>` e revise o SQL gerado antes de aplicar.
//
// O teste tests/integration/tables.test.ts compara este arquivo com o banco. O que o Drizzle não
// descreve (permissões) fica nas migrations.
//
// Aqui só há estrutura (D38): permissão, filtro, autoria e auditoria ficam em `repository.ts`. Os
// motivos de cada restrição estão no começo da migration inicial (`initial_schema`).

import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const privateSchema = pgSchema('private');

// Tabela do Supabase Auth, só como alvo de chave estrangeira. Sem `export`, o Drizzle Kit não
// tenta criá-la.
const auth = pgSchema('auth');
const authUsers = auth.table('users', { id: uuid().primaryKey() });

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instant = (name: string) => timestamp(name, { withTimezone: true });

const creation = { createdAt: instant('created_at').notNull().defaultNow() };

/**
 * Colunas de toda tabela do projeto (D35), menos os históricos `audit_logs` e `security_events`.
 * O Drizzle preenche as datas de criação e de alteração; os autores e a exclusão são do repositório.
 */
const controlColumns = {
  ...creation,
  updatedAt: instant('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
  deletedAt: instant('deleted_at'),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  deletedBy: uuid('deleted_by'),
};

/** Os três autores apontam para um perfil. Tabela nova usa isto junto com `controlColumns`. */
const authorForeignKeys = (
  table: string,
  t: Record<'createdBy' | 'updatedBy' | 'deletedBy', AnyPgColumn>,
  profile: AnyPgColumn = profiles.authUserId,
) =>
  [t.createdBy, t.updatedBy, t.deletedBy].map((column) =>
    foreignKey({
      name: `${table}_${column.name}_fkey`,
      columns: [column],
      foreignColumns: [profile],
    }).onDelete('restrict'),
  );

const normalizedEmail = sql`email = lower(email) and email ~ '^[^\\s@]+@[^\\s@]+$'`;
const validForUpTo7Days = sql`expires_at > created_at and expires_at <= created_at + interval '168 hours'`;
const in7Days = sql`now() + interval '168 hours'`;

// ---------------------------------------------------------------------------
// Card #2: identidade
// ---------------------------------------------------------------------------

export const profiles = pgTable(
  'profiles',
  {
    authUserId: uuid('auth_user_id').primaryKey(),
    name: text().notNull(),
    /** O e-mail do convite, gravado no cadastro. Só para mostrar e achar: quem prova o e-mail é o login. */
    email: text(),
    status: text({ enum: ['active', 'inactive'] }).notNull().default('active'),
    ...controlColumns,
  },
  (t) => [
    ...authorForeignKeys('profiles', t, t.authUserId),
    foreignKey({
      name: 'profiles_auth_user_id_fkey',
      columns: [t.authUserId],
      foreignColumns: [authUsers.id],
    }).onDelete('restrict'),
    check('profiles_name_check', sql`btrim(name) <> '' and char_length(name) <= 120`),
    check('profiles_email_check', normalizedEmail),
    check('profiles_status_check', sql`status in ('active', 'inactive')`),
  ],
);

export const userPrivileges = privateSchema
  .table(
    'user_privileges',
    {
      authUserId: uuid('auth_user_id').primaryKey(),
      isMaster: boolean('is_master').notNull().default(false),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('user_privileges', t),
      foreignKey({
        name: 'user_privileges_auth_user_id_fkey',
        columns: [t.authUserId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
    ],
  );

// ---------------------------------------------------------------------------
// Card #79: companhias (D36)
// ---------------------------------------------------------------------------

/** Agrupa ambientes e pessoas. Uma nunca enxerga outra. É inativada, nunca apagada de verdade. */
export const companies = pgTable(
  'companies',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    status: text({ enum: ['active', 'inactive'] }).notNull().default('active'),
    ...controlColumns,
  },
  (t) => [
    ...authorForeignKeys('companies', t),
    check('companies_name_check', sql`btrim(name) <> '' and char_length(name) <= 120`),
    check('companies_status_check', sql`status in ('active', 'inactive')`),
  ],
);

/**
 * Quem participa da companhia. É aqui, e só aqui, que fica o papel da pessoa. Pode não sobrar nenhum
 * administrador.
 */
export const companyMembers = pgTable(
  'company_members',
  {
    companyId: uuid('company_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text({ enum: ['company_admin', 'member'] }).notNull().default('member'),
    status: text({ enum: ['active', 'inactive'] }).notNull().default('active'),
    ...controlColumns,
  },
  (t) => [
    ...authorForeignKeys('company_members', t),
    primaryKey({ name: 'company_members_pkey', columns: [t.companyId, t.userId] }),
    foreignKey({
      name: 'company_members_company_id_fkey',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'company_members_user_id_fkey',
      columns: [t.userId],
      foreignColumns: [profiles.authUserId],
    }).onDelete('restrict'),
    check('company_members_role_check', sql`role in ('company_admin', 'member')`),
    check('company_members_status_check', sql`status in ('active', 'inactive')`),
    index('company_members_user_id_idx').on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// Card #3: ambientes e membros
// ---------------------------------------------------------------------------

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull(),
    name: text().notNull(),
    type: text({ enum: ['family'] }).notNull().default('family'),
    baseCurrency: text('base_currency', { enum: ['BRL', 'USD', 'EUR'] }).notNull().default('BRL'),
    timezone: text().notNull().default('America/Sao_Paulo'),
    status: text({ enum: ['active', 'inactive'] }).notNull().default('active'),
    /** Se não for quem criou o ambiente, só o Super Admin Master reativa. Vazio, com ele inativo: idem. */
    deactivatedBy: uuid('deactivated_by'),
    ...controlColumns,
  },
  (t) => [
    ...authorForeignKeys('workspaces', t),
    foreignKey({
      name: 'workspaces_deactivated_by_fkey',
      columns: [t.deactivatedBy],
      foreignColumns: [profiles.authUserId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'workspaces_company_id_fkey',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    index('workspaces_company_id_idx').on(t.companyId),
    check('active_has_no_deactivation', sql`status = 'inactive' or deactivated_by is null`),
    check('workspaces_name_check', sql`btrim(name) <> '' and char_length(name) <= 120`),
    check('workspaces_type_check', sql`type in ('family')`),
    check('workspaces_base_currency_check', sql`base_currency in ('BRL', 'USD', 'EUR')`),
    check(
      'workspaces_timezone_check',
      sql`timezone ~ '^[A-Za-z_]+(/[A-Za-z_-]+)+$' and (timestamptz '2000-01-01 00:00:00+00' at time zone timezone) is not null`,
    ),
    check('workspaces_status_check', sql`status in ('active', 'inactive')`),
  ],
);

/** Ambientes liberados para cada membro da companhia. Administrador não precisa de linha aqui. */
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    status: text({ enum: ['active', 'inactive'] }).notNull().default('active'),
    ...controlColumns,
  },
  (t) => [
    ...authorForeignKeys('workspace_members', t),
    primaryKey({ name: 'workspace_members_pkey', columns: [t.workspaceId, t.userId] }),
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
    check('workspace_members_status_check', sql`status in ('active', 'inactive')`),
    index('workspace_members_user_id_idx').on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// Card #6: convites
// ---------------------------------------------------------------------------

/** Convite de um administrador para quem ainda não está na lista da companhia. */
export const companyInvitations = privateSchema
  .table(
    'company_invitations',
    {
      id: uuid().primaryKey().defaultRandom(),
      companyId: uuid('company_id').notNull(),
      email: text().notNull(),
      role: text({ enum: ['company_admin', 'member'] }).notNull(),
      /**
       * Ambientes liberados para o membro. Sem chave estrangeira, que não existe para lista: a regra
       * confere na criação e de novo no aceite se cada um é da companhia.
       */
      workspaceIds: uuid('workspace_ids').array().notNull().default(sql`'{}'::uuid[]`),
      tokenHash: bytea('token_hash').notNull().unique('company_invitations_token_hash_key'),
      expiresAt: instant('expires_at').notNull().default(in7Days),
      status: text({ enum: ['pending', 'accepted', 'revoked'] }).notNull().default('pending'),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('company_invitations', t),
      foreignKey({
        name: 'company_invitations_company_id_fkey',
        columns: [t.companyId],
        foreignColumns: [companies.id],
      }).onDelete('restrict'),
      check('company_invitations_email_check', normalizedEmail),
      check('company_invitations_role_check', sql`role in ('company_admin', 'member')`),
      check('only_member_has_workspaces', sql`(role = 'member') = (cardinality(workspace_ids) > 0)`),
      check('company_invitations_token_hash_check', sql`octet_length(token_hash) = 32`),
      check('company_invitations_status_check', sql`status in ('pending', 'accepted', 'revoked')`),
      check('valid_for_up_to_7_days', validForUpTo7Days),
      uniqueIndex('company_invitations_one_pending_idx')
        .on(t.companyId, t.email)
        .where(sql`status = 'pending' and deleted_at is null`),
    ],
  );

/** Convite do Super Admin Master para criar uma companhia, já com o nome dela. Vale uma vez. */
export const companyCreationGrants = privateSchema
  .table(
    'company_creation_grants',
    {
      id: uuid().primaryKey().defaultRandom(),
      email: text().notNull(),
      companyName: text('company_name').notNull(),
      tokenHash: bytea('token_hash').notNull().unique('company_creation_grants_token_hash_key'),
      expiresAt: instant('expires_at').notNull().default(in7Days),
      status: text({ enum: ['pending', 'accepted', 'revoked'] }).notNull().default('pending'),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('company_creation_grants', t),
      check('company_creation_grants_email_check', normalizedEmail),
      check(
        'company_creation_grants_company_name_check',
        sql`btrim(company_name) <> '' and char_length(company_name) <= 120`,
      ),
      check('company_creation_grants_token_hash_check', sql`octet_length(token_hash) = 32`),
      check('company_creation_grants_status_check', sql`status in ('pending', 'accepted', 'revoked')`),
      check('valid_for_up_to_7_days', validForUpTo7Days),
      uniqueIndex('company_creation_grants_one_pending_idx')
        .on(t.email, t.companyName)
        .where(sql`status = 'pending' and deleted_at is null`),
    ],
  );

// ---------------------------------------------------------------------------
// Card #4: dispositivos e segurança
// ---------------------------------------------------------------------------

export const userDevices = privateSchema
  .table(
    'user_devices',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      name: text().notNull(),
      type: text({ enum: ['phone', 'tablet', 'computer', 'other'] }).notNull(),
      browser: text(),
      credentialHash: bytea('credential_hash')
        .notNull()
        .unique('user_devices_credential_hash_key'),
      verifiedAt: instant('verified_at'),
      revokedAt: instant('revoked_at'),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('user_devices', t),
      foreignKey({
        name: 'user_devices_user_id_fkey',
        columns: [t.userId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      unique('user_devices_id_user_id_key').on(t.id, t.userId),
      check('user_devices_name_check', sql`btrim(name) <> '' and char_length(name) <= 120`),
      check(
        'user_devices_type_check',
        sql`type in ('phone', 'tablet', 'computer', 'other')`,
      ),
      check(
        'user_devices_browser_check',
        sql`btrim(browser) <> '' and char_length(browser) <= 120`,
      ),
      check('deleted_only_if_revoked', sql`deleted_at is null or revoked_at is not null`),
      check('user_devices_credential_hash_check', sql`octet_length(credential_hash) = 32`),
      index('user_devices_user_id_idx').on(t.userId),
    ],
  );

export const deviceSessions = privateSchema
  .table(
    'device_sessions',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      deviceId: uuid('device_id').notNull(),
      // Id em `auth.sessions`, sem chave estrangeira: a linha continua aqui depois que a pessoa sai da
      // conta. O valor vem sempre do login conferido por `identify`, nunca do que o cliente enviou.
      sessionId: uuid('session_id').notNull(),
      expiresAt: instant('expires_at').notNull().default(sql`now() + interval '720 hours'`),
      revokedAt: instant('revoked_at'),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('device_sessions', t),
      foreignKey({
        name: 'session_of_device_owner',
        columns: [t.deviceId, t.userId],
        foreignColumns: [userDevices.id, userDevices.userId],
      }).onDelete('restrict'),
      check(
        'valid_for_up_to_30_days',
        sql`expires_at > created_at and expires_at <= created_at + interval '720 hours'`,
      ),
      // Com ela, "não revogada" já quer dizer "não apagada", inclusive no índice abaixo.
      check('deleted_only_if_ended', sql`deleted_at is null or revoked_at is not null`),
      uniqueIndex('device_sessions_one_per_session_idx')
        .on(t.sessionId)
        .where(sql`revoked_at is null`),
      index('device_sessions_user_id_device_id_idx').on(t.userId, t.deviceId),
    ],
  );

export const securityChallenges = privateSchema
  .table(
    'security_challenges',
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: uuid('user_id').notNull(),
      purpose: text({ enum: ['new_device'] }).notNull(),
      codeHash: bytea('code_hash').notNull(),
      expiresAt: instant('expires_at').notNull(),
      attempts: integer().notNull().default(0),
      consumedAt: instant('consumed_at'),
      ...controlColumns,
    },
    (t) => [
      ...authorForeignKeys('security_challenges', t),
      foreignKey({
        name: 'security_challenges_user_id_fkey',
        columns: [t.userId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check('security_challenges_purpose_check', sql`purpose in ('new_device')`),
      check('security_challenges_code_hash_check', sql`octet_length(code_hash) = 32`),
      check('security_challenges_attempts_check', sql`attempts >= 0`),
      check('expires_in_the_future', sql`expires_at > created_at`),
      index('security_challenges_user_id_idx').on(t.userId),
    ],
  );

export const securityEvents = privateSchema
  .table(
    'security_events',
    {
      id: uuid().primaryKey().defaultRandom(),
      actorId: uuid('actor_id'),
      type: text({
        enum: [
          'code_sent',
          'code_verified',
          'device_approved',
          'device_revoked',
          'session_revoked',
        ],
      }).notNull(),
      targetId: uuid('target_id'),
      result: text({ enum: ['success', 'failure'] }).notNull(),
      ...creation,
    },
    (t) => [
      foreignKey({
        name: 'security_events_actor_id_fkey',
        columns: [t.actorId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check(
        'known_type',
        sql`type in ('code_sent', 'code_verified', 'device_approved', 'device_revoked', 'session_revoked')`,
      ),
      check('security_events_result_check', sql`result in ('success', 'failure')`),
      index('security_events_actor_id_created_at_idx').on(t.actorId, t.createdAt.desc().nullsFirst()),
    ],
  );

// ---------------------------------------------------------------------------
// Card #74: auditoria
// ---------------------------------------------------------------------------

/** Histórico das alterações, gravado só pelo repositório. O backend não lê, não altera e não apaga. */
export const auditLogs = privateSchema
  .table(
    'audit_logs',
    {
      id: uuid().primaryKey().defaultRandom(),
      // Vazio quando não há login: convite sem ambiente ativo, revogado ao abrir o link.
      actorId: uuid('actor_id'),
      dbRole: text('db_role').notNull(),
      entity: text().notNull(),
      // Chave primária da linha. Se for composta, os valores vêm separados por "/".
      entityId: text('entity_id').notNull(),
      action: text({ enum: ['create', 'update', 'delete', 'restore'] }).notNull(),
      // Nomes das colunas que mudaram, inclusive as que não têm o valor gravado.
      fields: text().array(),
      before: jsonb(),
      after: jsonb().notNull(),
      requestId: uuid('request_id'),
      // Hora do relógio, e não da transação, para manter a ordem do que aconteceu dentro dela.
      createdAt: instant('created_at').notNull().default(sql`clock_timestamp()`),
    },
    (t) => [
      foreignKey({
        name: 'audit_logs_actor_id_fkey',
        columns: [t.actorId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check('audit_logs_action_check', sql`action in ('create', 'update', 'delete', 'restore')`),
      index('audit_logs_entity_idx').on(t.entity, t.entityId, t.createdAt),
      index('audit_logs_actor_id_created_at_idx').on(t.actorId, t.createdAt),
    ],
  );
