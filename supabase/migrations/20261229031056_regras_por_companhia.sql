-- Etapa 02, card #79: companhia obrigatória no ambiente, fim do proprietário e regras de RLS por companhia.
--
-- Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`. O que não aparece à primeira vista:
--
-- * `owner_role` sai porque era um valor fixo, usado só pela chave do proprietário, que saiu antes.
--   `owner_id` e `workspace_members.role` ficam, sem uso, como histórico.
-- * O administrador vê a linha do ambiente inativo, para poder reativá-lo. Os dados de dentro continuam
--   bloqueados, porque as outras tabelas usam só `ambientes_liberados`.
-- * Criar ambiente confere a companhia, e não o ambiente: ele ainda não existe quando a regra é avaliada.

ALTER TABLE "workspace_members" DROP CONSTRAINT "workspace_members_workspace_id_user_id_role_key";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP CONSTRAINT "proprietario_sempre_ativo";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP CONSTRAINT "proprietario_nunca_apagado";--> statement-breakpoint
DROP INDEX "workspace_members_um_proprietario_idx";--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "company_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspaces_company_id_idx" ON "workspaces" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "owner_role";--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "ativo_sem_inativacao" CHECK (status = 'inativo' or (inativado_por is null and not inativado_pelo_master));--> statement-breakpoint
CREATE POLICY "backend_le_as_companhias" ON "companies" AS PERMISSIVE FOR SELECT TO "app_backend" USING (id = any (array(select private.companhias_liberadas())) and (deleted_at is null or deleted_at = now()));--> statement-breakpoint
CREATE POLICY "backend_le_os_vinculos_da_companhia" ON "company_members" AS PERMISSIVE FOR SELECT TO "app_backend" USING ((company_id = any (array(select private.companhias_liberadas(array['administrador']))) or user_id = (select auth.uid()) and company_id = any (array(select private.companhias_liberadas()))) and (deleted_at is null or deleted_at = now()));--> statement-breakpoint
CREATE POLICY "backend_administra_os_vinculos_da_companhia" ON "company_members" AS PERMISSIVE FOR UPDATE TO "app_backend" USING (company_id = any (array(select private.companhias_liberadas(array['administrador']))) and deleted_at is null) WITH CHECK (company_id = any (array(select private.companhias_liberadas(array['administrador']))));--> statement-breakpoint
CREATE POLICY "backend_cria_ambientes" ON "workspaces" AS PERMISSIVE FOR INSERT TO "app_backend" WITH CHECK (company_id = any (array(select private.companhias_liberadas(array['administrador']))));--> statement-breakpoint
CREATE POLICY "backend_altera_os_ambientes_que_criou" ON "workspaces" AS PERMISSIVE FOR UPDATE TO "app_backend" USING (company_id = any (array(select private.companhias_liberadas(array['administrador']))) and created_by = (select auth.uid()) and deleted_at is null) WITH CHECK (company_id = any (array(select private.companhias_liberadas(array['administrador']))) and created_by = (select auth.uid()));--> statement-breakpoint
ALTER POLICY "backend_administra_os_vinculos" ON "workspace_members" TO app_backend USING (workspace_id = any (array(select private.ambientes_liberados(array['administrador']))) and deleted_at is null) WITH CHECK (workspace_id = any (array(select private.ambientes_liberados(array['administrador']))));--> statement-breakpoint
ALTER POLICY "backend_le_os_ambientes" ON "workspaces" TO app_backend USING ((id = any (array(select private.ambientes_liberados())) or company_id = any (array(select private.companhias_liberadas(array['administrador'])))) and (deleted_at is null or deleted_at = now()));
