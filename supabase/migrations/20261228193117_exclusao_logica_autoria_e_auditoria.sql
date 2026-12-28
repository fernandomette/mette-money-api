-- Etapa 02, card #74: colunas de exclusão lógica e autoria e a tabela de auditoria (decisão D35).
--
-- Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`. O que não aparece à primeira vista:
--
-- * A chave de `device_sessions` para `auth.sessions` sai porque apagava a linha quando a pessoa saía
--   da conta. A migration seguinte põe um gatilho no lugar, que encerra a linha.
-- * Só o índice de convite pendente passa a ignorar linhas apagadas. Hash de token e credencial
--   continuam únicos para sempre: um segredo apagado não pode voltar a valer.
-- * Dispositivo e sessão só são apagados depois de revogados, e o proprietário do ambiente não é
--   apagado sem antes transferir a posse.

CREATE TABLE "private"."audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"db_role" text NOT NULL,
	"entidade" text NOT NULL,
	"entidade_id" text NOT NULL,
	"acao" text NOT NULL,
	"campos" text[],
	"antes" jsonb,
	"depois" jsonb NOT NULL,
	"request_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "audit_logs_acao_check" CHECK (acao in ('criar', 'alterar', 'apagar', 'restaurar'))
);
--> statement-breakpoint
ALTER TABLE "private"."audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" DROP CONSTRAINT "device_sessions_session_id_fkey";
--> statement-breakpoint
DROP INDEX "private"."workspace_invitations_um_pendente_idx";--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "private"."audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entidade_idx" ON "private"."audit_logs" USING btree ("entidade","entidade_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "private"."audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "device_sessions_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" ADD CONSTRAINT "security_challenges_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "user_devices_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" ADD CONSTRAINT "user_privileges_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" ADD CONSTRAINT "workspace_creation_grants_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."profiles"("auth_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_invitations_um_pendente_idx" ON "private"."workspace_invitations" USING btree ("workspace_id","email") WHERE status = 'pendente' and deleted_at is null;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" ADD CONSTRAINT "apagada_so_encerrada" CHECK (deleted_at is null or revoked_at is not null);--> statement-breakpoint
ALTER TABLE "private"."user_devices" ADD CONSTRAINT "apagado_so_revogado" CHECK (deleted_at is null or revoked_at is not null);--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "proprietario_nunca_apagado" CHECK (role <> 'proprietario' or deleted_at is null);--> statement-breakpoint
ALTER POLICY "backend_le_o_proprio_perfil" ON "profiles" TO app_backend USING (auth_user_id = (select auth.uid()) and deleted_at is null);--> statement-breakpoint
ALTER POLICY "backend_altera_o_proprio_perfil_ativo" ON "profiles" TO app_backend USING (auth_user_id = (select auth.uid()) and status = 'ativo' and deleted_at is null) WITH CHECK (auth_user_id = (select auth.uid()) and status = 'ativo' and deleted_at is null);