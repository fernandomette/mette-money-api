-- Etapa 02, card #79: o papel saiu do ambiente. Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`.
--
-- `owner_role` sai porque tinha sempre o mesmo valor e só servia à chave que a migration anterior retirou.
-- `owner_id` e o papel antigo do vínculo ficam como histórico. Apagá-los é um passo separado.

ALTER TABLE "workspace_members" DROP CONSTRAINT "workspace_members_workspace_id_user_id_role_key";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP CONSTRAINT "proprietario_sempre_ativo";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP CONSTRAINT "proprietario_nunca_apagado";--> statement-breakpoint
DROP INDEX "workspace_members_um_proprietario_idx";--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "company_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspaces_company_id_idx" ON "workspaces" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "owner_role";--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "ativo_sem_inativacao" CHECK (status = 'inativo' or inativado_por is null);
