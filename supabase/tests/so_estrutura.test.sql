-- D35 e D38: o banco guarda dados e estrutura, sem regra; e nada é apagado de verdade.
-- Os testes olham o catálogo do PostgreSQL, então cobrem sozinhos cada tabela nova. Autoria, auditoria e
-- acesso são do backend: ver tests/integracao.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

create temp view tabelas as
  select c.oid, c.oid::regclass::text collate "default" as nome, c.relname, c.relrowsecurity
  from pg_class c
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p');

-- `tgisinternal` são os gatilhos que o próprio PostgreSQL cria para as chaves estrangeiras. O segundo
-- caso pega um gatilho nosso pendurado em tabela do Supabase, como a de login.
create temp view regras_no_banco as
  select 'gatilho em ' || t.tgrelid::regclass::text as item
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  where not t.tgisinternal and (
    t.tgrelid in (select oid from tabelas)
    or p.pronamespace in ('public'::regnamespace, 'private'::regnamespace))
  union all
  select 'função ' || oid::regprocedure::text from pg_proc
  where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all
  select 'regra de RLS em ' || polrelid::regclass::text from pg_policy where polrelid in (select oid from tabelas)
  union all
  select 'RLS ligado em ' || nome from tabelas where relrowsecurity
  union all
  select 'view ' || oid::regclass::text from pg_class
  where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('v', 'm');

create temp view sem_colunas as
  select nome, coluna
  from tabelas, (values
    ('created_at', 'timestamptz', true), ('updated_at', 'timestamptz', true), ('deleted_at', 'timestamptz', false),
    ('created_by', 'uuid', false), ('updated_by', 'uuid', false), ('deleted_by', 'uuid', false)
  ) as c (coluna, tipo, obrigatoria)
  where relname not in ('audit_logs', 'security_events') and not exists (
    select from pg_attribute
    where attrelid = oid and attname = coluna and atttypid = tipo::regtype and attnotnull = obrigatoria);

create temp view exclusao_de_verdade as
  select papel || ' em ' || nome as item
  from tabelas, unnest(array['app_backend', 'anon', 'authenticated', 'service_role']) as papel
  where has_table_privilege(papel, oid, 'delete, truncate')
  union all
  select 'cascata em ' || conname from pg_constraint
  where contype = 'f' and conrelid in (select oid from tabelas)
    and (confdeltype not in ('a', 'r') or confupdtype not in ('a', 'r'));

select ok((select count(*) >= 11 from tabelas), 'a conferência encontrou as tabelas do projeto');
select is_empty('select * from regras_no_banco', 'nenhum gatilho, função, view ou regra de RLS no banco');
select is_empty('select * from sem_colunas', 'toda tabela tem as datas e os autores');
select is_empty('select * from exclusao_de_verdade', 'ninguém além do dono do banco apaga linhas, nem em cascata');

-- Prova de que os testes acima pegam o que vier errado.
create table public.tabela_futura (id uuid primary key references public.profiles (auth_user_id) on delete cascade);
alter table public.tabela_futura enable row level security;
create policy regra on public.tabela_futura for select to app_backend using (true);
create function private.funcao_futura() returns trigger language plpgsql as 'begin return null; end';
create trigger gatilho after delete on public.tabela_futura for each row execute function private.funcao_futura();
create trigger gatilho after delete on auth.sessions for each row execute function private.funcao_futura();
create view public.view_futura as select 1 as um;
grant delete on public.tabela_futura to app_backend;
select set_eq(
  'select * from regras_no_banco',
  array['gatilho em tabela_futura', 'gatilho em auth.sessions', 'função private.funcao_futura()',
    'regra de RLS em tabela_futura', 'RLS ligado em tabela_futura', 'view view_futura'],
  'regra nova no banco é apontada'
);
select is((select count(*)::int from sem_colunas), 6, 'tabela futura sem as colunas é apontada');
select set_eq(
  'select * from exclusao_de_verdade',
  array['app_backend em tabela_futura', 'cascata em tabela_futura_id_fkey'],
  'permissão de apagar e exclusão em cascata são apontadas'
);

select is_empty(
  $$
    select nspname::text from pg_namespace, unnest(array['anon', 'authenticated']) as papel
    where nspname in ('public', 'private') and has_schema_privilege(papel, oid, 'create')
  $$,
  'usuários da API não criam objetos nos schemas do projeto'
);
select ok(
  not has_parameter_privilege('app_backend', 'session_replication_role', 'set'),
  'app_backend não consegue desligar as chaves estrangeiras'
);

select * from finish();

rollback;
