-- Etapa 02, card #79: retira a chave do proprietário do ambiente, que deixou de existir.
--
-- Não converte dados: nenhum banco com dados reais existe ainda. Num banco local com ambientes antigos, a
-- migration seguinte falha, porque `company_id` é obrigatório: recrie o banco.

-- A chave precisa sair antes das colunas e da restrição em que se apoia, o que a migration seguinte faz.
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
