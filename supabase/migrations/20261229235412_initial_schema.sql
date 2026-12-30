-- Estrutura inicial do banco, com todos os nomes em inglês (cards #2, #3, #4, #74 e #79).
--
-- Gerado pelo Drizzle Kit a partir de `src/database/tables.ts`. Substitui as migrations antigas, com nomes
-- em português: o banco só existia nas máquinas de desenvolvimento e foi recriado do zero.
-- O que não aparece à primeira vista:
--
-- * `profiles` guarda nome e status; `private.user_privileges` guarda `is_master`, separado do perfil.
-- * O schema `private` fica fora da API do Supabase (não está em `api.schemas` do config.jsonc). Ali
--   ficam as tabelas que guardam hash ou dizem quem está liberado.
-- * Prazos em horas porque "7 days" e "30 days" mudam de tamanho quando há horário de verão.
-- * `workspaces_timezone_check`: só nomes como America/Sao_Paulo. O PostgreSQL recusa com erro 22023 o
--   fuso que não conhece.
-- * `workspace_invitations_one_pending_idx`: um convite pendente por e-mail em cada ambiente, para que
--   revogar um não deixe outro valendo. Só este índice ignora linhas apagadas. Hash de token e de
--   credencial são únicos para sempre: um segredo apagado não pode voltar a valer.
-- * `workspace_invitations_role_check`: ninguém vira `owner` por convite.
-- * `single_recipient`: a autorização vai para o e-mail de quem ainda não tem cadastro ou para um usuário
--   existente, nunca os dois.
-- * `session_of_device_owner`: a chave leva o usuário junto, para não haver como liberar uma sessão usando
--   o dispositivo de outra pessoa.
-- * `device_sessions_one_per_session_idx`: uma liberação não revogada por sessão, para que revogar uma não
--   deixe outra valendo.
-- * `security_challenges.code_hash`: 32 bytes, o que recusa o código em texto. SHA-256 simples não serve:
--   o código é curto e seria descoberto testando todos. O card #8 deve usar HMAC-SHA-256, com chave fora
--   do banco. Sem valor padrão de validade nem limite de tentativas: são decisões do card #8.
-- * `known_type`, em `security_events`: lista fechada, sem campo de texto livre, para não haver onde
--   escrever código, token ou senha. `target_id` não tem chave estrangeira porque o histórico continua
--   depois que o alvo é apagado; `actor_id` fica vazio quando não se sabe quem é.
-- * Dispositivo e sessão só são apagados depois de revogados.

CREATE SCHEMA "private";
--> statement-breakpoint
CREATE TABLE "private"."audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"db_role" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"fields" text[],
	"before" jsonb,
	"after" jsonb NOT NULL,
	"request_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "audit_logs_action_check" CHECK (action in ('create', 'update', 'delete', 'restore'))
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "companies_name_check" CHECK (btrim(name) <> '' and char_length(name) <= 120),
	CONSTRAINT "companies_status_check" CHECK (status in ('active', 'inactive'))
);
--> statement-breakpoint
CREATE TABLE "company_members" (
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "company_members_pkey" PRIMARY KEY("company_id","user_id"),
	CONSTRAINT "company_members_role_check" CHECK (role in ('company_admin', 'member')),
	CONSTRAINT "company_members_status_check" CHECK (status in ('active', 'inactive'))
);
--> statement-breakpoint
CREATE TABLE "private"."device_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '720 hours' NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "valid_for_up_to_30_days" CHECK (expires_at > created_at and expires_at <= created_at + interval '720 hours'),
	CONSTRAINT "deleted_only_if_ended" CHECK (deleted_at is null or revoked_at is not null)
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"auth_user_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "profiles_name_check" CHECK (btrim(name) <> '' and char_length(name) <= 120),
	CONSTRAINT "profiles_status_check" CHECK (status in ('active', 'inactive'))
);
--> statement-breakpoint
CREATE TABLE "private"."security_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "security_challenges_purpose_check" CHECK (purpose in ('new_device')),
	CONSTRAINT "security_challenges_code_hash_check" CHECK (octet_length(code_hash) = 32),
	CONSTRAINT "security_challenges_attempts_check" CHECK (attempts >= 0),
	CONSTRAINT "expires_in_the_future" CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE TABLE "private"."security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"type" text NOT NULL,
	"target_id" uuid,
	"result" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "known_type" CHECK (type in ('code_sent', 'code_verified', 'device_approved', 'device_revoked', 'session_revoked')),
	CONSTRAINT "security_events_result_check" CHECK (result in ('success', 'failure'))
);
--> statement-breakpoint
CREATE TABLE "private"."user_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"browser" text,
	"credential_hash" "bytea" NOT NULL,
	"verified_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "user_devices_credential_hash_key" UNIQUE("credential_hash"),
	CONSTRAINT "user_devices_id_user_id_key" UNIQUE("id","user_id"),
	CONSTRAINT "user_devices_name_check" CHECK (btrim(name) <> '' and char_length(name) <= 120),
	CONSTRAINT "user_devices_type_check" CHECK (type in ('phone', 'tablet', 'computer', 'other')),
	CONSTRAINT "user_devices_browser_check" CHECK (btrim(browser) <> '' and char_length(browser) <= 120),
	CONSTRAINT "deleted_only_if_revoked" CHECK (deleted_at is null or revoked_at is not null),
	CONSTRAINT "user_devices_credential_hash_check" CHECK (octet_length(credential_hash) = 32)
);
--> statement-breakpoint
CREATE TABLE "private"."user_privileges" (
	"auth_user_id" uuid PRIMARY KEY NOT NULL,
	"is_master" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid
);
--> statement-breakpoint
CREATE TABLE "private"."workspace_creation_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"user_id" uuid,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '168 hours' NOT NULL,
	"consumed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "workspace_creation_grants_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "workspace_creation_grants_email_check" CHECK (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+$'),
	CONSTRAINT "workspace_creation_grants_token_hash_check" CHECK (octet_length(token_hash) = 32),
	CONSTRAINT "single_recipient" CHECK (num_nonnulls(email, user_id) = 1),
	CONSTRAINT "consumed_or_revoked" CHECK (num_nonnulls(consumed_at, revoked_at) <= 1),
	CONSTRAINT "valid_for_up_to_7_days" CHECK (expires_at > created_at and expires_at <= created_at + interval '168 hours')
);
--> statement-breakpoint
CREATE TABLE "private"."workspace_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '168 hours' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "workspace_invitations_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "workspace_invitations_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "workspace_invitations_email_check" CHECK (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+$'),
	CONSTRAINT "workspace_invitations_role_check" CHECK (role in ('member', 'admin')),
	CONSTRAINT "workspace_invitations_token_hash_check" CHECK (octet_length(token_hash) = 32),
	CONSTRAINT "workspace_invitations_status_check" CHECK (status in ('pending', 'accepted', 'revoked')),
	CONSTRAINT "valid_for_up_to_7_days" CHECK (expires_at > created_at and expires_at <= created_at + interval '168 hours')
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "workspace_members_pkey" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "workspace_members_role_check" CHECK (role in ('member', 'admin', 'owner')),
	CONSTRAINT "workspace_members_status_check" CHECK (status in ('active', 'inactive'))
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'family' NOT NULL,
	"owner_id" uuid,
	"base_currency" text DEFAULT 'BRL' NOT NULL,
	"timezone" text DEFAULT 'America/Sao_Paulo' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"deactivated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_by" uuid,
	CONSTRAINT "active_has_no_deactivation" CHECK (status = 'inactive' or deactivated_by is null),
	CONSTRAINT "workspaces_name_check" CHECK (btrim(name) <> '' and char_length(name) <= 120),
	CONSTRAINT "workspaces_type_check" CHECK (type in ('family')),
	CONSTRAINT "workspaces_base_currency_check" CHECK (base_currency in ('BRL', 'USD', 'EUR')),
	CONSTRAINT "workspaces_timezone_check" CHECK (timezone ~ '^[A-Za-z_]+(/[A-Za-z_-]+)+$' and (timestamptz '2000-01-01 00:00:00+00' at time zone timezone) is not null),
	CONSTRAINT "workspaces_status_check" CHECK (status in ('active', 'inactive'))
);
--> statement-breakpoint
ALTER TABLE "private"."audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "session_of_device_owner" FOREIGN KEY ("device_id","user_id") REFERENCES "private"."user_devices"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_events" ADD CONSTRAINT "security_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_deactivated_by_fkey" FOREIGN KEY ("deactivated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "private"."audit_logs" USING btree ("entity","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "private"."audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "company_members_user_id_idx" ON "company_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_sessions_one_per_session_idx" ON "private"."device_sessions" USING btree ("session_id") WHERE revoked_at is null;--> statement-breakpoint
CREATE INDEX "device_sessions_user_id_device_id_idx" ON "private"."device_sessions" USING btree ("user_id","device_id");--> statement-breakpoint
CREATE INDEX "security_challenges_user_id_idx" ON "private"."security_challenges" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "security_events_actor_id_created_at_idx" ON "private"."security_events" USING btree ("actor_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "user_devices_user_id_idx" ON "private"."user_devices" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_invitations_one_pending_idx" ON "private"."workspace_invitations" USING btree ("workspace_id","email") WHERE status = 'pending' and deleted_at is null;--> statement-breakpoint
CREATE INDEX "workspace_members_user_id_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspaces_company_id_idx" ON "workspaces" USING btree ("company_id");