// Descrição das tabelas em TypeScript (decisão D34). Para mudar uma tabela: altere aqui, rode
// `npm run db:generate -- --name <nome>` e revise o SQL gerado antes de aplicar.
//
// O teste tests/integracao/tabelas.test.ts compara este arquivo com o banco. O que o Drizzle não
// descreve (gatilhos, permissões, funções e chave conferida no fim da transação) fica nas migrations.
//
// Os motivos de cada regra estão comentados nas migrations dos cards #2, #3, #4, #74, #5 e #79.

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

// Tabela do Supabase Auth, só como alvo de chave estrangeira. Sem `export`, o Drizzle Kit não
// tenta criá-la.
const auth = pgSchema('auth');
const authUsers = auth.table('users', { id: uuid().primaryKey() });

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instante = (nome: string) => timestamp(nome, { withTimezone: true });

const criacao = { createdAt: instante('created_at').notNull().defaultNow() };

/**
 * Colunas de toda tabela do projeto (D35), menos os históricos `audit_logs` e `security_events`.
 * Quem preenche as datas de alteração e os três autores são os gatilhos, com o usuário da transação;
 * o backend não os envia. Para apagar, o backend preenche só `deletedAt`.
 */
const controle = {
  ...criacao,
  updatedAt: instante('updated_at').notNull().defaultNow(),
  deletedAt: instante('deleted_at'),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  deletedBy: uuid('deleted_by'),
};

/** Os três autores apontam para um perfil. Tabela nova usa isto junto com `controle`. */
const chavesDosAutores = (
  tabela: string,
  t: Record<'createdBy' | 'updatedBy' | 'deletedBy', AnyPgColumn>,
  perfil: AnyPgColumn = profiles.authUserId,
) =>
  [t.createdBy, t.updatedBy, t.deletedBy].map((coluna) =>
    foreignKey({
      name: `${tabela}_${coluna.name}_fkey`,
      columns: [coluna],
      foreignColumns: [perfil],
    }).onDelete('restrict'),
  );

// ---------------------------------------------------------------------------
// Cards #5 e #79: condições das regras de RLS
//
// Quem decide são as funções de `private`, na migration `papeis_por_companhia`. O
// `= any (array(select ...))` faz o PostgreSQL chamá-las uma vez por consulta, e não uma por linha, e
// ainda usar o índice que começa pelo ambiente ou pela companhia.
// ---------------------------------------------------------------------------

/**
 * Ambiente que a pessoa pode usar agora: todos os da companhia, se for administradora, ou só os
 * liberados, se for membro. Perfil, vínculos, companhia, ambiente e sessão precisam estar em ordem.
 */
const ambienteLiberado = (ambiente: AnyPgColumn) =>
  sql.raw(`${ambiente.name} = any (array(select private.ambientes_liberados()))`);

/** O mesmo, só para quem é administrador da companhia do ambiente. */
const ambienteAdministrado = (ambiente: AnyPgColumn) =>
  sql.raw(
    `${ambiente.name} = any (array(select private.ambientes_liberados(array['administrador'])))`,
  );

/** Companhia em que a pessoa participa, com qualquer papel. */
const companhiaLiberada = (companhia: AnyPgColumn) =>
  sql.raw(`${companhia.name} = any (array(select private.companhias_liberadas()))`);

/** Companhia em que a pessoa é administradora. */
const companhiaAdministrada = (companhia: AnyPgColumn) =>
  sql.raw(
    `${companhia.name} = any (array(select private.companhias_liberadas(array['administrador'])))`,
  );

/**
 * Linha apagada some das consultas. A exceção é a que esta mesma transação acabou de apagar: sem ela,
 * o PostgreSQL recusa (42501) o próprio `UPDATE` que preenche `deleted_at`. O gatilho
 * `registrar_autoria` grava `now()`, que é o início da transação, então só ela enxerga a linha.
 */
const naoApagada = sql`(deleted_at is null or deleted_at = now())`;

// ---------------------------------------------------------------------------
// Card #2: identidade
// ---------------------------------------------------------------------------

export const profiles = pgTable(
  'profiles',
  {
    authUserId: uuid('auth_user_id').primaryKey(),
    nome: text().notNull(),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...controle,
  },
  (t) => [
    ...chavesDosAutores('profiles', t, t.authUserId),
    foreignKey({
      name: 'profiles_auth_user_id_fkey',
      columns: [t.authUserId],
      foreignColumns: [authUsers.id],
    }).onDelete('restrict'),
    check('profiles_nome_check', sql`btrim(nome) <> '' and char_length(nome) <= 120`),
    check('profiles_status_check', sql`status in ('ativo', 'inativo')`),
    // A leitura não exige perfil ativo nem sessão aprovada: `comoUsuario` precisa dela para descobrir
    // que a conta está inativa e recusar, e o cadastro, para o fluxo de aprovar o dispositivo.
    pgPolicy('backend_le_o_proprio_perfil', {
      for: 'select',
      to: appBackend,
      using: sql`auth_user_id = (select auth.uid()) and deleted_at is null`,
    }),
    pgPolicy('backend_altera_o_proprio_perfil_ativo', {
      for: 'update',
      to: appBackend,
      using: sql`auth_user_id = (select auth.uid()) and (select private.sessao_aprovada())`,
      withCheck: sql`auth_user_id = (select auth.uid()) and (select private.sessao_aprovada())`,
    }),
  ],
).enableRLS();

export const userPrivileges = privado
  .table(
    'user_privileges',
    {
      authUserId: uuid('auth_user_id').primaryKey(),
      isAdmin: boolean('is_admin').notNull().default(false),
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('user_privileges', t),
      foreignKey({
        name: 'user_privileges_auth_user_id_fkey',
        columns: [t.authUserId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
    ],
  )
  .enableRLS();

// ---------------------------------------------------------------------------
// Card #79: companhias (D36)
// ---------------------------------------------------------------------------

export const companies = pgTable(
  'companies',
  {
    id: uuid().primaryKey().defaultRandom(),
    nome: text().notNull(),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...controle,
  },
  (t) => [
    ...chavesDosAutores('companies', t),
    check('companies_nome_check', sql`btrim(nome) <> '' and char_length(nome) <= 120`),
    check('companies_status_check', sql`status in ('ativo', 'inativo')`),
    pgPolicy('backend_le_as_companhias', {
      for: 'select',
      to: appBackend,
      using: sql`${companhiaLiberada(t.id)} and ${naoApagada}`,
    }),
  ],
).enableRLS();

/** Quem participa da companhia. É aqui, e só aqui, que fica o papel da pessoa. */
export const companyMembers = pgTable(
  'company_members',
  {
    companyId: uuid('company_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text({ enum: ['administrador', 'membro'] }).notNull().default('membro'),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...controle,
  },
  (t) => [
    ...chavesDosAutores('company_members', t),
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
    check('company_members_role_check', sql`role in ('administrador', 'membro')`),
    check('company_members_status_check', sql`status in ('ativo', 'inativo')`),
    index('company_members_user_id_idx').on(t.userId),
    // Administrador vê todos os vínculos da companhia; membro, só o próprio.
    pgPolicy('backend_le_os_vinculos_da_companhia', {
      for: 'select',
      to: appBackend,
      using: sql`(${companhiaAdministrada(t.companyId)} or user_id = (select auth.uid()) and ${companhiaLiberada(t.companyId)}) and ${naoApagada}`,
    }),
    // Pausar ou retirar alguém, inclusive outro administrador, a si mesmo e o último.
    pgPolicy('backend_administra_os_vinculos_da_companhia', {
      for: 'update',
      to: appBackend,
      using: sql`${companhiaAdministrada(t.companyId)} and deleted_at is null`,
      withCheck: companhiaAdministrada(t.companyId),
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// Card #3: ambientes, membros e convites
// ---------------------------------------------------------------------------

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull(),
    nome: text().notNull(),
    tipo: text({ enum: ['familiar'] }).notNull().default('familiar'),
    /** @deprecated Sem uso desde o card #79. Quem criou está em `createdBy`; o papel, em `companyMembers`. */
    ownerId: uuid('owner_id'),
    baseCurrency: text('base_currency', { enum: ['BRL', 'USD', 'EUR'] }).notNull().default('BRL'),
    timezone: text().notNull().default('America/Sao_Paulo'),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    // Quem inativou e se o ambiente só volta pelo Master. Preenchidos pelo gatilho
    // `situacao_do_ambiente`, que ignora o valor enviado.
    inativadoPor: uuid('inativado_por'),
    inativadoPeloMaster: boolean('inativado_pelo_master').notNull().default(false),
    ...controle,
  },
  (t) => [
    ...chavesDosAutores('workspaces', t),
    foreignKey({
      name: 'workspaces_owner_id_fkey',
      columns: [t.ownerId],
      foreignColumns: [profiles.authUserId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'workspaces_inativado_por_fkey',
      columns: [t.inativadoPor],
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
    check(
      'ativo_sem_inativacao',
      sql`status = 'inativo' or (inativado_por is null and not inativado_pelo_master)`,
    ),
    foreignKey({
      name: 'workspaces_company_id_fkey',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    index('workspaces_company_id_idx').on(t.companyId),
    // O administrador também vê a linha do ambiente inativo, para poder reativá-lo. Os dados de dentro
    // dele continuam bloqueados: nas outras tabelas vale só `ambienteLiberado`.
    pgPolicy('backend_le_os_ambientes', {
      for: 'select',
      to: appBackend,
      using: sql`(${ambienteLiberado(t.id)} or ${companhiaAdministrada(t.companyId)}) and ${naoApagada}`,
    }),
    pgPolicy('backend_cria_ambientes', {
      for: 'insert',
      to: appBackend,
      withCheck: companhiaAdministrada(t.companyId),
    }),
    // Ativar e desativar: só o administrador que criou. O gatilho `situacao_do_ambiente` recusa
    // reativar o que o Master inativou.
    pgPolicy('backend_altera_os_ambientes_que_criou', {
      for: 'update',
      to: appBackend,
      using: sql`${companhiaAdministrada(t.companyId)} and created_by = (select auth.uid()) and deleted_at is null`,
      withCheck: sql`${companhiaAdministrada(t.companyId)} and created_by = (select auth.uid())`,
    }),
  ],
).enableRLS();

/** Ambientes liberados para cada membro da companhia. Administrador não precisa de linha aqui. */
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** @deprecated Sem uso desde o card #79. O papel está em `companyMembers`. */
    role: text({ enum: ['membro', 'admin', 'proprietario'] }).notNull().default('membro'),
    status: text({ enum: ['ativo', 'inativo'] }).notNull().default('ativo'),
    ...controle,
  },
  (t) => [
    ...chavesDosAutores('workspace_members', t),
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
    check('workspace_members_role_check', sql`role in ('membro', 'admin', 'proprietario')`),
    check('workspace_members_status_check', sql`status in ('ativo', 'inativo')`),
    index('workspace_members_user_id_idx').on(t.userId),
    pgPolicy('backend_le_os_vinculos', {
      for: 'select',
      to: appBackend,
      using: sql`${ambienteLiberado(t.workspaceId)} and ${naoApagada}`,
    }),
    // Tirar um ambiente de um membro ou devolvê-lo.
    pgPolicy('backend_administra_os_vinculos', {
      for: 'update',
      to: appBackend,
      using: sql`${ambienteAdministrado(t.workspaceId)} and deleted_at is null`,
      withCheck: ambienteAdministrado(t.workspaceId),
    }),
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
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('workspace_invitations', t),
      foreignKey({
        name: 'workspace_invitations_workspace_id_fkey',
        columns: [t.workspaceId],
        foreignColumns: [workspaces.id],
      }).onDelete('restrict'),
      // Padrão de toda tabela do ambiente: alvo das chaves compostas de outras tabelas.
      unique('workspace_invitations_workspace_id_id_key').on(t.workspaceId, t.id),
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
        .where(sql`status = 'pendente' and deleted_at is null`),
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
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('workspace_creation_grants', t),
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
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('user_devices', t),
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
      check('apagado_so_revogado', sql`deleted_at is null or revoked_at is not null`),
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
      // Id em `auth.sessions`, sem chave estrangeira: a linha continua aqui depois que a pessoa sai da
      // conta. Quem confere se o login existe e é do mesmo usuário é o gatilho `conferir_sessao`.
      sessionId: uuid('session_id').notNull(),
      expiresAt: instante('expires_at').notNull().default(sql`now() + interval '720 hours'`),
      revokedAt: instante('revoked_at'),
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('device_sessions', t),
      foreignKey({
        name: 'sessao_do_dono_do_dispositivo',
        columns: [t.deviceId, t.userId],
        foreignColumns: [userDevices.id, userDevices.userId],
      }).onDelete('restrict'),
      check(
        'validade_de_ate_30_dias',
        sql`expires_at > created_at and expires_at <= created_at + interval '720 hours'`,
      ),
      // Com ela, "não revogada" já quer dizer "não apagada", inclusive no índice abaixo.
      check('apagada_so_encerrada', sql`deleted_at is null or revoked_at is not null`),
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
      ...controle,
    },
    (t) => [
      ...chavesDosAutores('security_challenges', t),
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

// ---------------------------------------------------------------------------
// Card #74: auditoria
// ---------------------------------------------------------------------------

/** Histórico das alterações, gravado só pelo gatilho `auditar`. O backend não escreve aqui. */
export const auditLogs = privado
  .table(
    'audit_logs',
    {
      id: uuid().primaryKey().defaultRandom(),
      // Vazio quando não há usuário na transação; `db_role` diz então de onde veio a mudança.
      actorId: uuid('actor_id'),
      dbRole: text('db_role').notNull(),
      entidade: text().notNull(),
      // Chave primária da linha. Se for composta, os valores vêm separados por "/".
      entidadeId: text('entidade_id').notNull(),
      acao: text({ enum: ['criar', 'alterar', 'apagar', 'restaurar'] }).notNull(),
      // Nomes das colunas que mudaram, inclusive as que não têm o valor gravado.
      campos: text().array(),
      antes: jsonb(),
      depois: jsonb().notNull(),
      requestId: uuid('request_id'),
      // Hora do relógio, e não da transação, para manter a ordem do que aconteceu dentro dela.
      createdAt: instante('created_at').notNull().default(sql`clock_timestamp()`),
    },
    (t) => [
      foreignKey({
        name: 'audit_logs_actor_id_fkey',
        columns: [t.actorId],
        foreignColumns: [profiles.authUserId],
      }).onDelete('restrict'),
      check('audit_logs_acao_check', sql`acao in ('criar', 'alterar', 'apagar', 'restaurar')`),
      index('audit_logs_entidade_idx').on(t.entidade, t.entidadeId, t.createdAt),
      index('audit_logs_actor_id_created_at_idx').on(t.actorId, t.createdAt),
    ],
  )
  .enableRLS();
