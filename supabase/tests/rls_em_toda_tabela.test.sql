-- Regra do projeto: RLS "default deny" em toda tabela do projeto.
-- Este teste olha o catálogo do PostgreSQL, então cobre sozinho cada tabela nova: se uma migration
-- criar tabela sem RLS, o CI fica vermelho.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(2);

select is_empty(
  $$
    select c.oid::regclass::text
    from pg_class c
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  $$,
  'toda tabela dos schemas public e private tem RLS ligado'
);

select is_empty(
  $$
    select papel
    from unnest(array['anon', 'authenticated']) as papel
    where has_schema_privilege(papel, 'public', 'create')
  $$,
  'usuários da API não podem criar objetos no schema public'
);

select * from finish();

rollback;
