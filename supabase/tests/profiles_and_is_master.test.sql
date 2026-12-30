-- T02: usuário tenta alterar `is_master` pela API. Esperado: operação negada, sem promoção.
-- Também cobre o status global (`profiles`), que o próprio usuário não pode ler nem mudar.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(25);

-- Dois usuários fictícios. O rollback do fim apaga tudo.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test'),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, name) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício');
insert into private.user_privileges (auth_user_id) values
  ('00000000-0000-4000-8000-00000000000a');

-- 1. Valores iniciais e regras das colunas
select results_eq(
  $$ select status from public.profiles where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array['active'], 'perfil novo começa ativo'
);
select results_eq(
  $$ select is_master from private.user_privileges where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array[false], 'is_master começa false'
);
select col_not_null('private', 'user_privileges', 'is_master', 'is_master não aceita vazio');
select hasnt_column('public', 'profiles', 'is_master', 'is_master não fica na tabela exposta pela API');
select throws_ok(
  $$ update public.profiles set status = 'suspended' $$,
  '23514', null, 'status só aceita ativo ou inativo'
);
select throws_ok(
  $$ update public.profiles set name = '   ' $$,
  '23514', null, 'nome não pode ficar em branco'
);
select throws_ok(
  $$ delete from auth.users where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23503', null, 'usuário com perfil não é apagado: a inativação preserva o histórico'
);

-- 2. Nenhum papel da API tem permissão, nem o do backend (service_role)
select is_empty(
  format(
    $$
      select role_name, permission
      from unnest(array['anon', 'authenticated', 'service_role']) as role_name,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permission
      where has_table_privilege(role_name, %L, permission)
    $$, table_name),
  'nenhum papel da API tem permissão em ' || table_name
)
from unnest(array['public.profiles', 'private.user_privileges']) as table_name;
select is_empty(
  $$
    select role_name from unnest(array['anon', 'authenticated', 'service_role']) as role_name
    where has_schema_privilege(role_name, 'private', 'usage')
  $$,
  'nenhum papel da API entra no schema private'
);
-- 3. T02 na prática: cada papel tenta e é recusado (42501 = permissão negada)
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select throws_ok(command, '42501', null, 'authenticated: ' || test_case)
from (values
  ('não se promove a admin', $$ update private.user_privileges set is_master = true $$),
  ('não cria registro de admin', $$ insert into private.user_privileges values ('00000000-0000-4000-8000-00000000000b', true) $$),
  ('não apaga registro de admin', $$ delete from private.user_privileges $$),
  ('não lê quem é admin', $$ select * from private.user_privileges $$),
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não muda o próprio status', $$ update public.profiles set status = 'inactive' where auth_user_id = auth.uid() $$),
  ('não cria perfil', $$ insert into public.profiles (auth_user_id, name) values (auth.uid(), 'Outro') $$),
  ('não apaga perfil', $$ delete from public.profiles $$)
) as t(test_case, command);

set local role anon;
select throws_ok(command, '42501', null, 'anon: ' || test_case)
from (values
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não altera is_master', $$ update private.user_privileges set is_master = true $$)
) as t(test_case, command);

set local role service_role;
select throws_ok(command, '42501', null, 'service_role: ' || test_case)
from (values
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não altera is_master', $$ update private.user_privileges set is_master = true $$)
) as t(test_case, command);
reset role;

-- 4. Nada mudou depois de todas as tentativas
select is_empty(
  $$ select 1 from private.user_privileges where is_master and auth_user_id in
     ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b') $$, 'ninguém foi promovido'
);
select is_empty(
  $$ select 1 from public.profiles where status <> 'active' and auth_user_id in
     ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b') $$, 'nenhum status mudou'
);

-- 5. Só o acesso administrativo ao banco altera
update private.user_privileges set is_master = true where auth_user_id = '00000000-0000-4000-8000-00000000000a';
select results_eq(
  $$ select is_master from private.user_privileges where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$, array[true],
  'administração do banco consegue definir is_master'
);

select * from finish();

rollback;
