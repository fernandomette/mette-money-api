-- Restrições de ambientes, vínculos e convites, coerência entre `owner_id` e o proprietário e acesso
-- negado às quatro tabelas. O aceite de convite (T05) é regra do backend: tests/integracao/convites.test.ts.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(38);

-- Usuários fictícios. O rollback do fim apaga tudo. Caio não confirmou o e-mail; Dora está inativa.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000c', 'caio@exemplo.test', null),
  ('00000000-0000-4000-8000-00000000000d', 'dora@exemplo.test', now());
insert into public.profiles (auth_user_id, nome, status) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia', 'ativo'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício', 'ativo'),
  ('00000000-0000-4000-8000-00000000000c', 'Caio Fictício', 'ativo'),
  ('00000000-0000-4000-8000-00000000000d', 'Dora Fictícia', 'inativo');

-- Ambiente 1 (ativo) e ambiente 2 (inativo), os dois da Ana.
insert into public.workspaces (id, nome, owner_id, status) values
  ('00000000-0000-4000-8000-000000000001', 'Casa Fictícia', '00000000-0000-4000-8000-00000000000a', 'ativo'),
  ('00000000-0000-4000-8000-000000000002', 'Casa Antiga', '00000000-0000-4000-8000-00000000000a', 'inativo');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'proprietario'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000a', 'proprietario');

-- 1. Valores iniciais e regras das colunas
select lives_ok('set constraints all immediate', 'ambiente com o seu proprietário é aceito');
set constraints all deferred;
select results_eq(
  $$ select tipo, base_currency, timezone from public.workspaces where id = '00000000-0000-4000-8000-000000000001' $$,
  $$ values ('familiar', 'BRL', 'America/Sao_Paulo') $$, 'ambiente novo é familiar, em reais e no fuso de São Paulo'
);
select throws_ok(comando, codigo, null, caso)
from (values
  ('ambiente: nome em branco é recusado', '23514', $$ update public.workspaces set nome = ' ' $$),
  ('ambiente: tipo desconhecido é recusado', '23514', $$ update public.workspaces set tipo = 'empresa' $$),
  ('ambiente: moeda fora de BRL, USD e EUR é recusada', '23514', $$ update public.workspaces set base_currency = 'GBP' $$),
  ('ambiente: fuso inexistente é recusado', '22023', $$ update public.workspaces set timezone = 'America/Lugar_Nenhum' $$),
  ('ambiente: fuso que não é um nome é recusado', '23514', $$ update public.workspaces set timezone = 'ABC+3' $$),
  ('ambiente: status desconhecido é recusado', '23514', $$ update public.workspaces set status = 'suspenso' $$),
  ('vínculo: papel desconhecido é recusado', '23514', $$ update public.workspace_members set role = 'visitante' $$),
  ('vínculo repetido no mesmo ambiente é recusado', '23505', $$ insert into public.workspace_members (workspace_id, user_id)
     values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a') $$)
) as t(caso, codigo, comando);

-- 2. `owner_id` e o vínculo de proprietário nunca discordam (a chave é conferida no fim da transação)
select throws_ok(comando || '; set constraints all immediate', codigo, null, caso)
from (values
  ('ambiente sem vínculo de proprietário é recusado', '23503', $$ insert into public.workspaces (nome, owner_id)
     values ('Sem dono', '00000000-0000-4000-8000-00000000000a') $$),
  ('owner_id não aponta para quem não é proprietário', '23503',
    $$ update public.workspaces set owner_id = '00000000-0000-4000-8000-00000000000b' $$),
  ('proprietário não é rebaixado sem transferir a posse', '23503', $$ update public.workspace_members set role = 'membro' $$),
  ('proprietário não é apagado', '23514', $$ update public.workspace_members set deleted_at = now() $$),
  ('proprietário não é inativado', '23514', $$ update public.workspace_members set status = 'inativo' $$),
  ('ambiente não tem dois proprietários', '23505', $$ insert into public.workspace_members (workspace_id, user_id, role)
     values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000b', 'proprietario') $$)
) as t(caso, codigo, comando);
select lives_ok(
  $$
    update public.workspace_members set role = 'admin' where workspace_id = '00000000-0000-4000-8000-000000000002';
    insert into public.workspace_members (workspace_id, user_id, role)
      values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000b', 'proprietario');
    update public.workspaces set owner_id = '00000000-0000-4000-8000-00000000000b'
      where id = '00000000-0000-4000-8000-000000000002';
    set constraints all immediate
  $$,
  'transferir a posse nas duas tabelas, na mesma transação, funciona'
);
set constraints all deferred;

-- 3. Regras do convite e da autorização de criação
-- Cria um convite com token conhecido, só para os testes.
create function pg_temp.convidar(
  token text, email text, papel text default 'membro',
  ambiente uuid default '00000000-0000-4000-8000-000000000001', criado timestamptz default now()
) returns void language sql as $$
  insert into private.workspace_invitations (workspace_id, email, role, token_hash, created_at, expires_at)
  values (ambiente, email, papel, sha256(convert_to(token, 'UTF8')), criado, criado + interval '168 hours');
$$;

select throws_ok(comando, codigo, null, caso)
from (values
  ('convite: e-mail com maiúscula é recusado', '23514', $$ select pg_temp.convidar('x', 'Bruno@exemplo.test') $$),
  ('convite: e-mail com espaço é recusado', '23514', $$ select pg_temp.convidar('x', ' bruno@exemplo.test') $$),
  ('convite: ninguém é convidado como proprietário', '23514', $$ select pg_temp.convidar('x', 'bruno@exemplo.test', 'proprietario') $$),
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
) as t(caso, codigo, comando);
select lives_ok(
  $$ insert into private.workspace_creation_grants (email, token_hash) values ('nova@exemplo.test', sha256('g')) $$,
  'autorização de criação só por e-mail é aceita'
);

select pg_temp.convidar('primeiro', 'bruno@exemplo.test');
select throws_ok(
  $$ select pg_temp.convidar('segundo', 'bruno@exemplo.test') $$,
  '23505', null, 'só um convite pendente por e-mail em cada ambiente'
);
update private.workspace_invitations set deleted_at = now() where email = 'bruno@exemplo.test';
select throws_ok(
  $$ select pg_temp.convidar('primeiro', 'outra@exemplo.test') $$,
  '23505', null, 'token de convite apagado não é reaproveitado'
);
select lives_ok(
  $$ select pg_temp.convidar('terceiro', 'bruno@exemplo.test') $$,
  'convite apagado não impede um novo para o mesmo e-mail'
);

-- 4. Nenhum papel da API tem acesso às tabelas
create temp table tabelas (nome text);
insert into tabelas values ('public.workspaces'), ('public.workspace_members'),
  ('private.workspace_invitations'), ('private.workspace_creation_grants');

select is_empty(
  format(
    $$
      select papel, permissao
      from unnest(array['anon', 'authenticated', 'service_role']) as papel,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permissao
      where has_table_privilege(papel, %L, permissao)
    $$, nome),
  'nenhum papel da API tem permissão em ' || nome
) from tabelas;
-- Na prática, com a sessão da Ana, que é proprietária (42501 = permissão negada)
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select throws_ok(comando, '42501', null, 'authenticated: ' || caso)
from (values
  ('não lê ambientes', 'select * from public.workspaces'),
  ('não lê vínculos', 'select * from public.workspace_members'),
  ('não muda o próprio papel', $$ update public.workspace_members set role = 'admin' $$),
  ('não lê convites', 'select * from private.workspace_invitations'),
  ('não lê autorizações', 'select * from private.workspace_creation_grants')
) as t(caso, comando);
reset role;

select * from finish();

rollback;
