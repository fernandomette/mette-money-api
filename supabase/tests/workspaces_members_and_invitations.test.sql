-- Restrições de companhias, ambientes, vínculos e convites, e acesso negado às seis tabelas. O aceite de convite (T05) é regra do backend: tests/integration/invitations.test.ts.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

-- Usuários fictícios. O rollback do fim apaga tudo. Caio não confirmou o e-mail; Dora está inativa.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000c', 'caio@exemplo.test', null),
  ('00000000-0000-4000-8000-00000000000d', 'dora@exemplo.test', now());
insert into public.profiles (auth_user_id, name, status) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia', 'active'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício', 'active'),
  ('00000000-0000-4000-8000-00000000000c', 'Caio Fictício', 'active'),
  ('00000000-0000-4000-8000-00000000000d', 'Dora Fictícia', 'inactive');

-- Uma companhia da Ana, com o ambiente 1 (ativo) e o ambiente 2 (inativo).
insert into public.companies (id, name) values ('00000000-0000-4000-8000-0000000000f1', 'Família Fictícia');
insert into public.company_members (company_id, user_id, role) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a', 'company_admin');
insert into public.workspaces (id, name, company_id, status) values
  ('00000000-0000-4000-8000-000000000001', 'Casa Fictícia', '00000000-0000-4000-8000-0000000000f1', 'active'),
  ('00000000-0000-4000-8000-000000000002', 'Casa Antiga', '00000000-0000-4000-8000-0000000000f1', 'inactive');
insert into public.workspace_members (workspace_id, user_id) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a');

-- 1. Valores iniciais e regras das colunas
select results_eq(
  $$ select type, base_currency, timezone from public.workspaces where id = '00000000-0000-4000-8000-000000000001' $$,
  $$ values ('family', 'BRL', 'America/Sao_Paulo') $$, 'ambiente novo é familiar, em reais e no fuso de São Paulo'
);
select throws_ok(command, code, null, test_case)
from (values
  ('ambiente: nome em branco é recusado', '23514', $$ update public.workspaces set name = ' ' $$),
  ('ambiente: tipo desconhecido é recusado', '23514', $$ update public.workspaces set type = 'business' $$),
  ('ambiente: moeda fora de BRL, USD e EUR é recusada', '23514', $$ update public.workspaces set base_currency = 'GBP' $$),
  ('ambiente: fuso inexistente é recusado', '22023', $$ update public.workspaces set timezone = 'America/Lugar_Nenhum' $$),
  ('ambiente: fuso que não é um nome é recusado', '23514', $$ update public.workspaces set timezone = 'ABC+3' $$),
  ('ambiente: status desconhecido é recusado', '23514', $$ update public.workspaces set status = 'suspended' $$),
  ('vínculo: papel desconhecido é recusado', '23514', $$ update public.workspace_members set role = 'guest' $$),
  ('vínculo repetido no mesmo ambiente é recusado', '23505', $$ insert into public.workspace_members (workspace_id, user_id)
     values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a') $$),
  ('ambiente sem companhia é recusado', '23502', $$ insert into public.workspaces (name) values ('Sem companhia') $$),
  ('ambiente de companhia inexistente é recusado', '23503',
    $$ insert into public.workspaces (name, company_id) values ('Solto', gen_random_uuid()) $$),
  ('ambiente ativo não diz quem inativou', '23514',
    $$ update public.workspaces set deactivated_by = '00000000-0000-4000-8000-00000000000a' where status = 'active' $$),
  ('companhia: nome em branco é recusado', '23514', $$ update public.companies set name = ' ' $$),
  ('companhia: status desconhecido é recusado', '23514', $$ update public.companies set status = 'suspended' $$),
  ('vínculo com a companhia: papel antigo é recusado', '23514', $$ update public.company_members set role = 'owner' $$),
  ('vínculo com a companhia: status desconhecido é recusado', '23514', $$ update public.company_members set status = 'suspended' $$),
  ('vínculo repetido na mesma companhia é recusado', '23505', $$ insert into public.company_members (company_id, user_id)
     values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a') $$)
) as t(test_case, code, command);

-- 2. Regras do convite e da autorização de criação
-- Cria um convite com token conhecido, só para os testes.
create function pg_temp.invite(
  token text, email text, role_name text default 'member',
  workspace uuid default '00000000-0000-4000-8000-000000000001', created timestamptz default now()
) returns void language sql as $$
  insert into private.workspace_invitations (workspace_id, email, role, token_hash, created_at, expires_at)
  values (workspace, email, role_name, sha256(convert_to(token, 'UTF8')), created, created + interval '168 hours');
$$;

select throws_ok(command, code, null, test_case)
from (values
  ('convite: e-mail com maiúscula é recusado', '23514', $$ select pg_temp.invite('x', 'Bruno@exemplo.test') $$),
  ('convite: e-mail com espaço é recusado', '23514', $$ select pg_temp.invite('x', ' bruno@exemplo.test') $$),
  ('convite: ninguém é convidado como proprietário', '23514', $$ select pg_temp.invite('x', 'bruno@exemplo.test', 'owner') $$),
  ('convite: token em texto no lugar do hash é recusado', '23514', $$ insert into private.workspace_invitations
     (workspace_id, email, token_hash) values ('00000000-0000-4000-8000-000000000001', 'x@exemplo.test', 'token') $$),
  ('convite: validade acima de 7 dias é recusada', '23514', $$ insert into private.workspace_invitations
     (workspace_id, email, token_hash, expires_at)
     values ('00000000-0000-4000-8000-000000000001', 'x@exemplo.test', sha256('x'), now() + interval '169 hours') $$),
  ('autorização: sem destinatário é recusada', '23514', $$ insert into private.workspace_creation_grants (token_hash)
     values (sha256('x')) $$),
  ('autorização: e-mail e usuário juntos são recusados', '23514', $$ insert into private.workspace_creation_grants
     (email, user_id, token_hash) values ('ana@exemplo.test', '00000000-0000-4000-8000-00000000000a', sha256('x')) $$),
  ('autorização: consumida e revogada ao mesmo tempo é recusada', '23514', $$ insert into private.workspace_creation_grants
     (email, token_hash, consumed_at, revoked_at) values ('x@exemplo.test', sha256('x'), now(), now()) $$)
) as t(test_case, code, command);
select lives_ok(
  $$ insert into private.workspace_creation_grants (email, token_hash) values ('nova@exemplo.test', sha256('g')) $$,
  'autorização de criação só por e-mail é aceita'
);

select pg_temp.invite('primeiro', 'bruno@exemplo.test');
select throws_ok(
  $$ select pg_temp.invite('segundo', 'bruno@exemplo.test') $$,
  '23505', null, 'só um convite pendente por e-mail em cada ambiente'
);
update private.workspace_invitations set deleted_at = now() where email = 'bruno@exemplo.test';
select throws_ok(
  $$ select pg_temp.invite('primeiro', 'outra@exemplo.test') $$,
  '23505', null, 'token de convite apagado não é reaproveitado'
);
select lives_ok(
  $$ select pg_temp.invite('terceiro', 'bruno@exemplo.test') $$,
  'convite apagado não impede um novo para o mesmo e-mail'
);

-- 3. Nenhum papel da API tem acesso às tabelas
create temp table tables (name text);
insert into tables values ('public.companies'), ('public.company_members'), ('public.workspaces'), ('public.workspace_members'),
  ('private.workspace_invitations'), ('private.workspace_creation_grants');

select is_empty(
  format(
    $$
      select role_name, permission
      from unnest(array['anon', 'authenticated', 'service_role']) as role_name,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permission
      where has_table_privilege(role_name, %L, permission)
    $$, name),
  'nenhum papel da API tem permissão em ' || name
) from tables;
-- Na prática, com a sessão da Ana, que é administradora (42501 = permissão negada)
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select throws_ok(command, '42501', null, 'authenticated: ' || test_case)
from (values
  ('não lê companhias', 'select * from public.companies'),
  ('não muda o próprio papel na companhia', $$ update public.company_members set role = 'company_admin' $$),
  ('não lê ambientes', 'select * from public.workspaces'),
  ('não lê vínculos', 'select * from public.workspace_members'),
  ('não muda o próprio papel', $$ update public.workspace_members set role = 'admin' $$),
  ('não lê convites', 'select * from private.workspace_invitations'),
  ('não lê autorizações', 'select * from private.workspace_creation_grants')
) as t(test_case, command);
reset role;

select * from finish();

rollback;
