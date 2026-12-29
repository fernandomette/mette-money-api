-- Card #5 (T01): além das tabelas, os outros caminhos até os dados: views, funções, sequências,
-- objetos que ainda serão criados, arquivos (Storage) e avisos em tempo real (Realtime).
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;

select plan(15);

-- `public` aqui é o PostgreSQL chamando "qualquer usuário"; não é o schema.
create temp view abertos as
  select papel, c.oid::regclass::text collate "default" as objeto
  from pg_class c, unnest(array['anon', 'authenticated', 'service_role']) as papel
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and (
    c.relkind in ('r', 'p', 'v', 'm', 'f') and (
      has_table_privilege(papel, c.oid, 'select, insert, update, delete, truncate, references, trigger')
      or has_any_column_privilege(papel, c.oid, 'select, insert, update, references'))
    or c.relkind = 'S' and has_sequence_privilege(papel, c.oid, 'usage, select, update'))
  union all
  select papel, p.oid::regprocedure::text
  from pg_proc p, unnest(array['public', 'anon', 'authenticated', 'service_role']) as papel
  where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and has_function_privilege(papel, p.oid, 'execute');

create temp view views_perigosas as
  select oid::regclass::text collate "default" as nome from pg_class
  where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and (
    relkind in ('m', 'f')
    or relkind = 'v' and not coalesce(reloptions, '{}') && array['security_invoker=true', 'security_invoker=on', 'security_invoker=1']);

-- 1. O que existe hoje
select is_empty('select * from abertos', 'os papéis da API não alcançam tabela, view, sequência nem função');
select is_empty('select * from views_perigosas', 'toda view respeita as regras de quem consulta');

-- 2. O que ainda vai ser criado, sem ninguém se lembrar de fechar
create table public.tabela_futura (id int generated always as identity primary key);
create sequence public.sequencia_futura;
create function public.funcao_futura() returns int language sql as 'select 1';
create function private.funcao_futura() returns int language sql as 'select 1';
create view public.view_futura as select * from public.tabela_futura;
create materialized view public.copia_futura as select * from public.tabela_futura;
select is_empty('select * from abertos', 'objeto novo já nasce fechado para os papéis da API');
select set_eq('select * from views_perigosas', array['view_futura', 'copia_futura'],
  'view sem security_invoker e view materializada são apontadas');
alter view public.view_futura set (security_invoker = true);
drop materialized view public.copia_futura;
select is_empty('select * from views_perigosas', 'view com security_invoker passa');
grant execute on function public.funcao_futura() to anon;
grant select (id) on public.tabela_futura to authenticated;
select set_eq('select * from abertos', $$ values ('anon', 'funcao_futura()'), ('authenticated', 'tabela_futura') $$,
  'permissão dada por engano é apontada');

-- 3. Arquivos: nenhum uso ainda. Sem regra, o RLS do Storage nega tudo a quem não é administrador.
select has_table('storage', 'objects', 'o Storage está instalado');
select is_empty(
  $$ select policyname from pg_policies where schemaname = 'storage' $$,
  'nenhuma regra libera arquivos'
);
select is_empty(
  $$
    select distinct c.oid::regclass from pg_class c, unnest(array['anon', 'authenticated']) as papel
    where c.relnamespace = 'storage'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
      and has_table_privilege(papel, c.oid, 'select, insert, update, delete')
  $$,
  'toda tabela do Storage que a API alcança tem RLS ligado'
);
select is_empty('select id from storage.buckets where public', 'nenhuma pasta de arquivos é pública');

-- 4. Realtime: nenhuma tabela é transmitida e nenhum canal privado foi liberado.
select has_table('realtime', 'messages', 'o Realtime está instalado');
select is_empty(
  $$ select pubname, schemaname, tablename from pg_publication_tables where schemaname in ('public', 'private') $$,
  'nenhuma tabela do projeto é transmitida em tempo real'
);
select is_empty('select pubname from pg_publication where puballtables', 'nem existe transmissão de todas as tabelas');
select is_empty(
  $$ select policyname from pg_policies where schemaname = 'realtime' $$, 'nenhuma regra libera canal privado'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass), 'os canais privados têm RLS ligado'
);

select * from finish();

rollback;
