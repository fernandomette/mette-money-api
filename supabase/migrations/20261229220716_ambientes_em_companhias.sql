-- Etapa 02, card #79: leva os ambientes que já existem para as companhias e dá as permissões do backend.

-- ---------------------------------------------------------------------------
-- Linhas que já existiam
-- ---------------------------------------------------------------------------

-- Uma companhia para cada ambiente, com o mesmo nome. Juntar ambientes na mesma companhia daria a um
-- administrador acesso a ambientes que ele não alcançava. Não se sabe quem desativou os inativos:
-- `inativado_por` fica vazio, e então só o Master reativa.
update public.workspaces set company_id = gen_random_uuid();

insert into public.companies (id, nome) select company_id, nome from public.workspaces;

-- Proprietário e admin do ambiente viram administradores da companhia. Vínculo inativo ou apagado
-- continua sem dar acesso.
insert into public.company_members (company_id, user_id, role, status, deleted_at, deleted_by)
select w.company_id, m.user_id,
  case when m.role = 'membro' then 'membro' else 'administrador' end, m.status, m.deleted_at, m.deleted_by
from public.workspace_members m join public.workspaces w on w.id = m.workspace_id;

-- O proprietário deixou de existir. A chave precisa sair antes das colunas e da restrição em que se
-- apoia, o que a migration seguinte faz.
alter table public.workspaces drop constraint workspaces_owner_e_proprietario;

comment on table public.companies is
  'Companhia: agrupa ambientes e pessoas. Uma nunca enxerga outra. É inativada, nunca apagada de verdade.';
comment on table public.company_members is
  'Vínculo de uma pessoa com uma companhia, com o papel dela. Pode não sobrar nenhum administrador.';
comment on table public.workspace_members is
  'Ambientes liberados para cada membro da companhia. Administrador não precisa de linha aqui.';
comment on column public.workspaces.owner_id is
  'Sem uso desde o card #79: quem criou está em created_by. Guardada só como histórico.';
comment on column public.workspace_members.role is
  'Sem uso desde o card #79: o papel está em company_members. Guardada só como histórico.';

-- ---------------------------------------------------------------------------
-- Permissões do backend: só o que o código de hoje usa
-- ---------------------------------------------------------------------------

-- Papel, pessoa e companhia do vínculo não entram em nenhuma lista de alteração. Nome e situação da
-- companhia são do Master (painel, card próprio).
grant select on public.companies to app_backend;
grant select, insert, update (status, deleted_at, deleted_by, updated_at, updated_by)
  on public.company_members to app_backend;
grant insert, update (status, inativado_por, updated_at, updated_by) on public.workspaces to app_backend;

-- Saber se quem aceita um convite é Master. Só leitura: `is_admin` continua fora do alcance do backend.
grant select (auth_user_id, is_admin, deleted_at) on private.user_privileges to app_backend;
