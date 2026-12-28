-- T02: usuário tenta alterar `is_admin` pela API. Esperado: operação negada, sem promoção.
-- Também cobre o status global (`profiles`), que o próprio usuário não pode ler nem mudar.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(31);

-- Dois usuários fictícios. O rollback do fim apaga tudo.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test'),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, nome) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício');
insert into private.user_privileges (auth_user_id) values
  ('00000000-0000-4000-8000-00000000000a');

-- 1. Valores iniciais e regras das colunas
select results_eq(
  $$ select status from public.profiles where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array['ativo'], 'perfil novo começa ativo'
);
select results_eq(
  $$ select is_admin from private.user_privileges where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array[false], 'is_admin começa false'
);
select col_not_null('private', 'user_privileges', 'is_admin', 'is_admin não aceita vazio');
select hasnt_column('public', 'profiles', 'is_admin', 'is_admin não fica na tabela exposta pela API');
select throws_ok(
  $$ update public.profiles set status = 'suspenso' $$,
  '23514', null, 'status só aceita ativo ou inativo'
);
select throws_ok(
  $$ update public.profiles set nome = '   ' $$,
  '23514', null, 'nome não pode ficar em branco'
);
select throws_ok(
  $$ delete from auth.users where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23503', null, 'usuário com perfil não é apagado: a inativação preserva o histórico'
);

-- 2. Nenhum papel da API tem permissão, nem o do backend (service_role), que ignora RLS
select is_empty(
  format(
    $$
      select papel, permissao
      from unnest(array['anon', 'authenticated', 'service_role']) as papel,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permissao
      where has_table_privilege(papel, %L, permissao)
    $$, tabela),
  'nenhum papel da API tem permissão em ' || tabela
)
from unnest(array['public.profiles', 'private.user_privileges']) as tabela;
select is_empty(
  $$
    select papel from unnest(array['anon', 'authenticated', 'service_role']) as papel
    where has_schema_privilege(papel, 'private', 'usage')
  $$,
  'nenhum papel da API entra no schema private'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'private.user_privileges'::regclass),
  'user_privileges tem RLS ligado'
);

-- 3. T02 na prática: cada papel tenta e é recusado (42501 = permissão negada)
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select throws_ok(comando, '42501', null, 'authenticated: ' || caso)
from (values
  ('não se promove a admin', $$ update private.user_privileges set is_admin = true $$),
  ('não cria registro de admin', $$ insert into private.user_privileges values ('00000000-0000-4000-8000-00000000000b', true) $$),
  ('não apaga registro de admin', $$ delete from private.user_privileges $$),
  ('não lê quem é admin', $$ select * from private.user_privileges $$),
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não muda o próprio status', $$ update public.profiles set status = 'inativo' where auth_user_id = auth.uid() $$),
  ('não cria perfil', $$ insert into public.profiles (auth_user_id, nome) values (auth.uid(), 'Outro') $$),
  ('não apaga perfil', $$ delete from public.profiles $$)
) as t(caso, comando);

set local role anon;
select throws_ok(comando, '42501', null, 'anon: ' || caso)
from (values
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não altera is_admin', $$ update private.user_privileges set is_admin = true $$)
) as t(caso, comando);

set local role service_role;
select throws_ok(comando, '42501', null, 'service_role: ' || caso)
from (values
  ('não lê perfis', $$ select * from public.profiles $$),
  ('não altera is_admin', $$ update private.user_privileges set is_admin = true $$)
) as t(caso, comando);
reset role;

-- 4. Segunda barreira: mesmo se um card futuro der permissão por engano, o RLS sem política nega
grant usage on schema private to authenticated;
grant select, insert, update on public.profiles, private.user_privileges to authenticated;
set local role authenticated;
select is_empty('select * from public.profiles', 'RLS: com permissão indevida, nenhum perfil aparece');
select is_empty('select * from private.user_privileges', 'RLS: com permissão indevida, nenhum admin aparece');
select is_empty(
  'update private.user_privileges set is_admin = true returning 1',
  'RLS: com permissão indevida, a promoção não atinge nenhuma linha'
);
select throws_ok(
  $$ insert into private.user_privileges values ('00000000-0000-4000-8000-00000000000b', true) $$,
  '42501', null, 'RLS: com permissão indevida, não cria registro de admin'
);
reset role;

-- 5. Nada mudou depois de todas as tentativas
select is_empty('select 1 from private.user_privileges where is_admin', 'ninguém foi promovido');
select is_empty(
  $$ select 1 from public.profiles where status <> 'ativo' and auth_user_id in
     ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b') $$, 'nenhum status mudou'
);

-- 6. Só o acesso administrativo ao banco altera, e `updated_at` acompanha
update public.profiles set updated_at = '2000-01-01', status = 'inativo'
where auth_user_id = '00000000-0000-4000-8000-00000000000a';
select results_eq(
  $$ select status, updated_at = now() from public.profiles where auth_user_id = '00000000-0000-4000-8000-00000000000a' $$,
  $$ values ('inativo', true) $$, 'administração do banco inativa o usuário e updated_at é do servidor'
);
update private.user_privileges set is_admin = true;
select results_eq(
  'select is_admin from private.user_privileges', array[true],
  'administração do banco consegue definir is_admin'
);

select * from finish();

rollback;
