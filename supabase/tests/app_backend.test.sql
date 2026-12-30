-- D33: o usuário do backend no banco tem só o necessário e não tem como conseguir mais.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

select set_eq(
  $$
    select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolinherit
    from pg_roles where rolname = 'app_backend'
  $$,
  $$ values (false, false, false, false, false, false) $$,
  'app_backend não é superusuário e não cria papéis nem bancos'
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
    select format('%s: %s', c.oid::regclass, p.permission)
    from pg_class c,
         unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as p (permission)
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace, 'auth'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_table_privilege('app_backend', c.oid, p.permission)
  $$,
  array[
    'profiles: select', 'profiles: insert', 'companies: select', 'companies: insert', 'company_members: select', 'company_members: insert',
    'workspaces: select', 'workspaces: insert', 'workspace_members: select', 'workspace_members: insert',
    'private.company_invitations: select', 'private.company_invitations: insert',
    'private.company_creation_grants: select', 'private.company_creation_grants: insert', 'private.device_sessions: select', 'private.audit_logs: insert'
  ],
  'em tabelas inteiras: lê oito, cria perfil, companhia, ambiente, vínculos e convites e só inclui na auditoria'
);
select set_eq(
  $$
    select format('%s.%s: %s', c.oid::regclass, a.attname, p.permission)
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped,
         unnest(array['select', 'insert', 'update', 'references']) as p (permission)
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace, 'auth'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_column_privilege('app_backend', c.oid, a.attnum, p.permission)
      and not has_table_privilege('app_backend', c.oid, p.permission)
  $$,
  array[
    'profiles.name: update', 'profiles.updated_at: update', 'profiles.updated_by: update',
    'company_members.role: update', 'company_members.status: update', 'company_members.deleted_at: update', 'company_members.deleted_by: update',
    'company_members.updated_at: update', 'company_members.updated_by: update',
    'workspaces.status: update', 'workspaces.deactivated_by: update', 'workspaces.updated_at: update',
    'workspaces.updated_by: update',
    'workspace_members.status: update', 'workspace_members.deleted_at: update', 'workspace_members.deleted_by: update',
    'workspace_members.updated_at: update', 'workspace_members.updated_by: update',
    'private.company_invitations.status: update', 'private.company_invitations.updated_at: update',
    'private.company_invitations.updated_by: update',
    'private.company_creation_grants.status: update', 'private.company_creation_grants.updated_at: update',
    'private.company_creation_grants.updated_by: update',
    'private.user_privileges.auth_user_id: select', 'private.user_privileges.is_master: select',
    'private.user_privileges.deleted_at: select',
    'private.user_devices.id: select', 'private.user_devices.user_id: select', 'private.user_devices.verified_at: select',
    'private.user_devices.revoked_at: select', 'private.user_devices.deleted_at: select',
    'private.device_sessions.revoked_at: update', 'private.device_sessions.updated_at: update',
    'private.device_sessions.updated_by: update'
  ],
  'em colunas: nunca altera quem criou, a pessoa, a companhia nem o ambiente da linha'
);

select is_empty(
  $$
    select oid::regprocedure from pg_proc
    where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and has_function_privilege('app_backend', oid, 'execute')
  $$,
  'não executa nenhuma função do projeto'
);

select is_empty(
  $$
    select s from unnest(array['auth', 'storage', 'realtime']) as s
    where has_schema_privilege('app_backend', s, 'usage')
    union all
    select nspname from pg_namespace
    where nspname !~ '^pg_temp_' and has_schema_privilege('app_backend', oid, 'create')
  $$,
  'app_backend não entra em auth, storage e realtime nem cria objetos em schema nenhum'
);

-- Vale para as tabelas de hoje e para as próximas: os papéis da API sem nenhuma permissão.
select is_empty(
  $$
    select role_name, c.oid::regclass, permission
    from pg_class c,
         unnest(array['anon', 'authenticated', 'service_role']) as role_name,
         unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permission
    where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
      and c.relkind in ('r', 'p', 'v', 'm')
      and has_table_privilege(role_name, c.oid, permission)
  $$,
  'os papéis da API do Supabase não têm acesso a nenhuma tabela do projeto'
);
select * from finish();

rollback;
