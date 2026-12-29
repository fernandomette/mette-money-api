-- D33: o usuário do backend no banco tem só o necessário e não tem como conseguir mais.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

select set_eq(
  $$
    select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolinherit
    from pg_roles where rolname = 'app_backend'
  $$,
  $$ values (false, false, false, false, false, false) $$,
  'app_backend não é superusuário, não ignora RLS e não cria papéis nem bancos'
);

select is_empty(
  $$ select roleid::regrole from pg_auth_members where member = 'app_backend'::regrole $$,
  'app_backend não participa de nenhum papel, então não tem qual assumir'
);

select is_empty(
  $$
    select oid::regclass::text from pg_class where relowner = 'app_backend'::regrole
    union all
    select nspname::text from pg_namespace where nspowner = 'app_backend'::regrole
    union all
    select oid::regprocedure::text from pg_proc where proowner = 'app_backend'::regrole
  $$,
  'app_backend não é dono de nada'
);

-- As listas completas do que ele alcança. Cada card que liberar algo atualiza aqui, à vista
-- de quem revisa.
select set_eq(
  $$
    select format('%s: %s', c.oid::regclass, p.permissao)
    from pg_class c,
         unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as p (permissao)
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace, 'auth'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_table_privilege('app_backend', c.oid, p.permissao)
  $$,
  array['profiles: select', 'companies: select', 'company_members: select', 'workspaces: select', 'workspace_members: select'],
  'em tabelas inteiras, só lê perfis, companhias, ambientes e vínculos'
);
select set_eq(
  $$
    select format('%s.%s: %s', c.oid::regclass, a.attname, p.permissao)
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped,
         unnest(array['insert', 'update', 'references']) as p (permissao)
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace, 'auth'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_column_privilege('app_backend', c.oid, a.attnum, p.permissao)
  $$,
  array['profiles.nome: update',
    'company_members.status: update', 'company_members.deleted_at: update',
    'workspace_members.status: update', 'workspace_members.deleted_at: update',
    'workspaces.company_id: insert', 'workspaces.nome: insert', 'workspaces.base_currency: insert',
    'workspaces.timezone: insert', 'workspaces.status: update'],
  'em colunas, só altera o nome do perfil, pausa ou remove vínculos, cria ambiente e o ativa ou desativa'
);

-- Executadas só por dentro das regras de RLS: sem entrar em `private`, ele não as chama pelo nome.
select set_eq(
  $$
    select oid::regprocedure::text from pg_proc
    where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and has_function_privilege('app_backend', oid, 'execute')
  $$,
  array['private.sessao_aprovada()', 'private.ambientes_liberados(text[])', 'private.companhias_liberadas(text[])'],
  'em funções, só as três que conferem o acesso'
);

select is_empty(
  $$
    select s from unnest(array['private', 'auth', 'storage', 'realtime']) as s
    where has_schema_privilege('app_backend', s, 'usage')
    union all
    select nspname from pg_namespace
    where nspname !~ '^pg_temp_' and has_schema_privilege('app_backend', oid, 'create')
  $$,
  'app_backend não entra em private, auth, storage e realtime nem cria objetos em schema nenhum'
);

-- Vale para as tabelas de hoje e para as próximas: os papéis da API sem nenhuma permissão.
select is_empty(
  $$
    select papel, c.oid::regclass, permissao
    from pg_class c,
         unnest(array['anon', 'authenticated', 'service_role']) as papel,
         unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permissao
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_table_privilege(papel, c.oid, permissao)
  $$,
  'os papéis da API do Supabase não têm acesso a nenhuma tabela do projeto'
);
select is_empty(
  $$
    select policyname from pg_policies
    where schemaname in ('public', 'private') and roles <> array['app_backend']::name[]
  $$,
  'toda regra de RLS é só para o app_backend'
);

select * from finish();

rollback;
