-- Etapa 02, card #79: retira a chave do proprietário do ambiente, que deixou de existir.
--
-- Não converte dados: nenhum banco com dados reais existe ainda. Num banco local com ambientes antigos, a
-- migration seguinte falha, porque `company_id` é obrigatório: recrie o banco.

-- A chave precisa sair antes das colunas e da restrição em que se apoia, o que a migration seguinte faz.
alter table public.workspaces drop constraint workspaces_owner_e_proprietario;
