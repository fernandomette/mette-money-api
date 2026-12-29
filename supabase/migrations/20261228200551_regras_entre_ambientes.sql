-- Etapa 02, card #5: regras de RLS entre ambientes, geradas pelo Drizzle Kit a partir de
-- `src/banco/tabelas.ts`. Quem decide o acesso são as funções da migration anterior.
--
-- * `= any (array(select ...))` faz a função rodar uma vez por consulta e permite usar o índice.
-- * `deleted_at = now()` deixa a transação que apagou a linha ainda enxergá-la. Sem isso, o PostgreSQL
--   recusa (42501) o próprio UPDATE que preenche `deleted_at`.
-- * Alterar o próprio perfil passa a exigir a sessão aprovada; ler, não.
-- * O índice único (workspace_id, id) é o alvo das chaves compostas, que impedem relação entre
--   ambientes diferentes.

ALTER TABLE "private"."workspace_invitations" ADD CONSTRAINT "workspace_invitations_workspace_id_id_key" UNIQUE("workspace_id","id");--> statement-breakpoint
CREATE POLICY "backend_le_os_vinculos" ON "workspace_members" AS PERMISSIVE FOR SELECT TO "app_backend" USING (workspace_id = any (array(select private.ambientes_liberados())) and (deleted_at is null or deleted_at = now()));--> statement-breakpoint
CREATE POLICY "backend_administra_os_vinculos" ON "workspace_members" AS PERMISSIVE FOR UPDATE TO "app_backend" USING (workspace_id = any (array(select private.ambientes_liberados(array['admin', 'proprietario']))) and role <> 'proprietario' and deleted_at is null) WITH CHECK (workspace_id = any (array(select private.ambientes_liberados(array['admin', 'proprietario']))) and role <> 'proprietario');--> statement-breakpoint
CREATE POLICY "backend_le_os_ambientes" ON "workspaces" AS PERMISSIVE FOR SELECT TO "app_backend" USING (id = any (array(select private.ambientes_liberados())) and (deleted_at is null or deleted_at = now()));--> statement-breakpoint
ALTER POLICY "backend_altera_o_proprio_perfil_ativo" ON "profiles" TO app_backend USING (auth_user_id = (select auth.uid()) and (select private.sessao_aprovada())) WITH CHECK (auth_user_id = (select auth.uid()) and (select private.sessao_aprovada()));