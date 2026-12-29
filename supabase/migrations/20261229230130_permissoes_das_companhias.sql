-- Etapa 02, card #79: permissões do backend nas companhias. Só o que o código de hoje usa.

-- Papel, pessoa e companhia do vínculo não entram em nenhuma lista de alteração. Nome e situação da
-- companhia são do Master (painel, card próprio).
grant select on public.companies to app_backend;
grant select, insert, update (status, deleted_at, deleted_by, updated_at, updated_by)
  on public.company_members to app_backend;
grant insert, update (status, inativado_por, updated_at, updated_by) on public.workspaces to app_backend;
