-- Base da D38: o RLS sai das tabelas. Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`.
--
-- Quem decide o acesso passa a ser o backend: `src/banco/acesso.ts` e `src/banco/repositorio.ts`. As
-- tabelas continuam fechadas para `anon`, `authenticated` e `service_role`, que não têm nenhuma
-- permissão nelas (cards #2 a #5). Quem confere é `supabase/tests/superficies_fechadas.test.sql`.

ALTER TABLE "private"."audit_logs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."device_sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "profiles" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."security_challenges" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."security_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."user_devices" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."user_privileges" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."workspace_creation_grants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private"."workspace_invitations" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_members" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspaces" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "backend_le_o_proprio_perfil" ON "profiles" CASCADE;--> statement-breakpoint
DROP POLICY "backend_altera_o_proprio_perfil_ativo" ON "profiles" CASCADE;--> statement-breakpoint
DROP POLICY "backend_le_os_vinculos" ON "workspace_members" CASCADE;--> statement-breakpoint
DROP POLICY "backend_administra_os_vinculos" ON "workspace_members" CASCADE;--> statement-breakpoint
DROP POLICY "backend_le_os_ambientes" ON "workspaces" CASCADE;