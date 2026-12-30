-- Card #5: toda tabela com `workspace_id` segue o mesmo padrão. A receita está no AGENTS.md.
-- Que o backend filtra pelo ambiente está em tests/integration/isolation.test.ts.
-- As conferências olham o catálogo do PostgreSQL, então cobrem sozinhas cada tabela nova.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;

select plan(10);

-- A coluna que diz de qual ambiente é a linha: `workspace_id` ou, na própria `workspaces`, o `id`.
create temp view tables as
  select c.oid, c.oid::regclass::text collate "default" as name, a.attnum as workspace, a.attnotnull and a.atttypid = 'uuid'::regtype as required
  from pg_class c join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p')
    and a.attname = case when c.oid = 'public.workspaces'::regclass then 'id' else 'workspace_id' end;

create temp view foreign_keys as
  select k.oid, k.conrelid, k.confrelid, k.conname, exists (
    select from unnest(k.conkey, k.confkey) as pair (source, target)
    where pair.source = o.workspace and pair.target = d.workspace) as carries_workspace
  from pg_constraint k join tables d on d.oid = k.confrelid left join tables o on o.oid = k.conrelid
  where k.contype = 'f';

-- O que cada tabela tem de errado.
create temp view problems as
  select name, 'workspace_id não é uuid obrigatório' as problem from tables where not required
  union all
  select name, 'workspace_id não aponta para workspaces' from tables t
  where oid <> 'public.workspaces'::regclass and not exists (
    select from foreign_keys where conrelid = t.oid and confrelid = 'public.workspaces'::regclass and carries_workspace)
  union all
  -- `workspace_members` não tem `id`: a chave dela já é (workspace_id, user_id).
  select name, 'falta a chave única (workspace_id, id)' from tables t
  where oid not in ('public.workspaces'::regclass, 'public.workspace_members'::regclass) and not exists (
    select from pg_constraint k where k.conrelid = t.oid and k.contype in ('u', 'p') and k.conkey = array[t.workspace,
      (select attnum from pg_attribute where attrelid = t.oid and attname = 'id')])
  union all
  select conrelid::regclass::text, 'a chave ' || conname || ' não leva o ambiente' from foreign_keys where not carries_workspace;

select is_empty('select * from problems', 'toda tabela do ambiente segue o padrão');
select ok((select count(*) >= 2 from tables), 'a conferência encontrou as tabelas do ambiente');

-- Prova de que cada problema seria apontado em uma tabela futura.
create table public.target (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id),
  unique (workspace_id, id)
);
create table public.wrong_account (id uuid primary key, workspace_id text, deleted_at timestamptz);
create table public.wrong_entry (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id),
  target_id uuid references public.target (id)
);
create table public.item_without_workspace (id uuid primary key, target_id uuid references public.target (id));
select set_eq(
  'select * from problems',
  $$ values
    ('wrong_account', 'workspace_id não é uuid obrigatório'),
    ('wrong_account', 'workspace_id não aponta para workspaces'),
    ('wrong_account', 'falta a chave única (workspace_id, id)'),
    ('wrong_entry', 'falta a chave única (workspace_id, id)'),
    ('wrong_entry', 'a chave wrong_entry_target_id_fkey não leva o ambiente'),
    ('item_without_workspace', 'a chave item_without_workspace_target_id_fkey não leva o ambiente') $$,
  'cada desvio do padrão é apontado'
);
drop table public.wrong_account, public.wrong_entry, public.item_without_workspace, public.target;

-- A receita na prática: duas tabelas fictícias, com as mesmas peças que as financeiras terão.
create table public.example_account (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  deleted_at timestamptz,
  unique (workspace_id, id)
);
create table public.example_entry (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  account_id uuid not null,
  deleted_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, account_id) references public.example_account (workspace_id, id) on delete restrict
);
select is_empty('select * from problems', 'tabelas feitas com a receita passam');

create function pg_temp.id(suffix text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(suffix, 12, '0'))::uuid;
$$;
insert into auth.users (id, email) values (pg_temp.id('a'), 'ana@exemplo.test'), (pg_temp.id('b'), 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, name) values (pg_temp.id('a'), 'Ana Fictícia'), (pg_temp.id('b'), 'Bruno Fictício');
insert into public.companies (id, name) values (pg_temp.id('f1'), 'Família Fictícia'), (pg_temp.id('f2'), 'Outra Fictícia');
insert into public.workspaces (id, name, company_id) values
  (pg_temp.id('1'), 'Casa Fictícia', pg_temp.id('f1')), (pg_temp.id('2'), 'Sítio Fictício', pg_temp.id('f2'));
insert into public.example_account (id, workspace_id) values (pg_temp.id('c1'), pg_temp.id('1')), (pg_temp.id('c2'), pg_temp.id('2'));

select lives_ok(
  $$ insert into public.example_entry (workspace_id, account_id) values (pg_temp.id('1'), pg_temp.id('c1')) $$,
  'relação dentro do mesmo ambiente é aceita'
);
select throws_ok(command, '23503', null, test_case)
from (values
  ('lançamento de um ambiente não usa a conta de outro',
    $$ insert into public.example_entry (workspace_id, account_id) values (pg_temp.id('1'), pg_temp.id('c2')) $$),
  ('nem passa a usar depois', $$ update public.example_entry set account_id = pg_temp.id('c2') $$),
  ('nem muda de ambiente levando a conta', $$ update public.example_entry set workspace_id = pg_temp.id('2') $$),
  ('conta com lançamento não muda de ambiente',
    $$ update public.example_account set workspace_id = pg_temp.id('2') where id = pg_temp.id('c1') $$)
) as t(test_case, command);

select throws_ok(
  $$ insert into public.example_entry (workspace_id, account_id) values (null, pg_temp.id('c1')) $$,
  '23502', null, 'linha sem ambiente é recusada'
);

select * from finish();

rollback;
