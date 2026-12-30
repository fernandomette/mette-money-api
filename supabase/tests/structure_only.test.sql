-- D35 e D38: o banco guarda dados e estrutura, sem regra; e nada é apagado de verdade.
-- Os testes olham o catálogo do PostgreSQL, então cobrem sozinhos cada tabela nova. Autoria, auditoria e
-- acesso são do backend: ver tests/integration.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

create temp view tables as
  select c.oid, c.oid::regclass::text collate "default" as name, c.relname, c.relrowsecurity
  from pg_class c
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p');

-- `tgisinternal` são os gatilhos que o próprio PostgreSQL cria para as chaves estrangeiras. O segundo
-- caso pega um gatilho nosso pendurado em tabela do Supabase, como a de login.
create temp view database_rules as
  select 'gatilho em ' || t.tgrelid::regclass::text as item
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  where not t.tgisinternal and (
    t.tgrelid in (select oid from tables)
    or p.pronamespace in ('public'::regnamespace, 'private'::regnamespace))
  union all
  select 'função ' || oid::regprocedure::text from pg_proc
  where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all
  select 'regra de RLS em ' || polrelid::regclass::text from pg_policy where polrelid in (select oid from tables)
  union all
  select 'RLS ligado em ' || name from tables where relrowsecurity
  union all
  select 'view ' || oid::regclass::text from pg_class
  where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('v', 'm');

create temp view missing_columns as
  select name, column_name
  from tables, (values
    ('created_at', 'timestamptz', true), ('updated_at', 'timestamptz', true), ('deleted_at', 'timestamptz', false),
    ('created_by', 'uuid', false), ('updated_by', 'uuid', false), ('deleted_by', 'uuid', false)
  ) as c (column_name, type, required)
  where relname not in ('audit_logs', 'security_events') and not exists (
    select from pg_attribute
    where attrelid = oid and attname = column_name and atttypid = type::regtype and attnotnull = required);

create temp view real_deletes as
  select role_name || ' em ' || name as item
  from tables, unnest(array['app_backend', 'anon', 'authenticated', 'service_role']) as role_name
  where has_table_privilege(role_name, oid, 'delete, truncate')
  union all
  select 'cascata em ' || conname from pg_constraint
  where contype = 'f' and conrelid in (select oid from tables)
    and (confdeltype not in ('a', 'r') or confupdtype not in ('a', 'r'));

select ok((select count(*) >= 13 from tables), 'a conferência encontrou as tabelas do projeto');
select is_empty('select * from database_rules', 'nenhum gatilho, função, view ou regra de RLS no banco');
select is_empty('select * from missing_columns', 'toda tabela tem as datas e os autores');
select is_empty('select * from real_deletes', 'ninguém além do dono do banco apaga linhas, nem em cascata');

-- Prova de que os testes acima pegam o que vier errado.
create table public.future_table (id uuid primary key references public.profiles (auth_user_id) on delete cascade);
alter table public.future_table enable row level security;
create policy test_rule on public.future_table for select to app_backend using (true);
create function private.future_function() returns trigger language plpgsql as 'begin return null; end';
create trigger test_trigger after delete on public.future_table for each row execute function private.future_function();
create trigger test_trigger after delete on auth.sessions for each row execute function private.future_function();
create view public.future_view as select 1 as one;
grant delete on public.future_table to app_backend;
select set_eq(
  'select * from database_rules',
  array['gatilho em future_table', 'gatilho em auth.sessions', 'função private.future_function()',
    'regra de RLS em future_table', 'RLS ligado em future_table', 'view future_view'],
  'regra nova no banco é apontada'
);
select is((select count(*)::int from missing_columns), 6, 'tabela futura sem as colunas é apontada');
select set_eq(
  'select * from real_deletes',
  array['app_backend em future_table', 'cascata em future_table_id_fkey'],
  'permissão de apagar e exclusão em cascata são apontadas'
);

select is_empty(
  $$
    select nspname::text from pg_namespace, unnest(array['anon', 'authenticated']) as role_name
    where nspname in ('public', 'private') and has_schema_privilege(role_name, oid, 'create')
  $$,
  'usuários da API não criam objetos nos schemas do projeto'
);
select ok(
  not has_parameter_privilege('app_backend', 'session_replication_role', 'set'),
  'app_backend não consegue desligar as chaves estrangeiras'
);

select * from finish();

rollback;
