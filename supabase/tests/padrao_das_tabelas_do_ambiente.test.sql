-- Card #5: toda tabela com `workspace_id` segue o mesmo padrão. A receita está no AGENTS.md.
-- Que o backend filtra pelo ambiente está em tests/integracao/isolamento.test.ts.
-- As conferências olham o catálogo do PostgreSQL, então cobrem sozinhas cada tabela nova.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;

select plan(11);

-- A coluna que diz de qual ambiente é a linha: `workspace_id` ou, na própria `workspaces`, o `id`.
create temp view tabelas as
  select c.oid, c.oid::regclass::text collate "default" as nome, a.attnum as ambiente, a.attnotnull and a.atttypid = 'uuid'::regtype as obrigatoria
  from pg_class c join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p')
    and a.attname = case when c.oid = 'public.workspaces'::regclass then 'id' else 'workspace_id' end;

create temp view chaves as
  select k.oid, k.conrelid, k.confrelid, k.conname, exists (
    select from unnest(k.conkey, k.confkey) as par (origem, destino)
    where par.origem = o.ambiente and par.destino = d.ambiente) as leva_o_ambiente
  from pg_constraint k join tabelas d on d.oid = k.confrelid left join tabelas o on o.oid = k.conrelid
  where k.contype = 'f';

-- O que cada tabela tem de errado.
create temp view problemas as
  select nome, 'workspace_id não é uuid obrigatório' as problema from tabelas where not obrigatoria
  union all
  select nome, 'workspace_id não aponta para workspaces' from tabelas t
  where oid <> 'public.workspaces'::regclass and not exists (
    select from chaves where conrelid = t.oid and confrelid = 'public.workspaces'::regclass and leva_o_ambiente)
  union all
  -- `workspace_members` não tem `id`: a chave dela já é (workspace_id, user_id).
  select nome, 'falta a chave única (workspace_id, id)' from tabelas t
  where oid not in ('public.workspaces'::regclass, 'public.workspace_members'::regclass) and not exists (
    select from pg_constraint k where k.conrelid = t.oid and k.contype in ('u', 'p') and k.conkey = array[t.ambiente,
      (select attnum from pg_attribute where attrelid = t.oid and attname = 'id')])
  union all
  select conrelid::regclass::text, 'a chave ' || conname || ' não leva o ambiente' from chaves where not leva_o_ambiente;

select is_empty('select * from problemas', 'toda tabela do ambiente segue o padrão');
select ok((select count(*) >= 3 from tabelas), 'a conferência encontrou as tabelas do ambiente');

-- Prova de que cada problema seria apontado em uma tabela futura.
create table public.conta_errada (id uuid primary key, workspace_id text, deleted_at timestamptz);
create table public.lancamento_errado (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id),
  convite_id uuid references private.workspace_invitations (id)
);
create table public.item_sem_ambiente (id uuid primary key, convite_id uuid references private.workspace_invitations (id));
select set_eq(
  'select * from problemas',
  $$ values
    ('conta_errada', 'workspace_id não é uuid obrigatório'),
    ('conta_errada', 'workspace_id não aponta para workspaces'),
    ('conta_errada', 'falta a chave única (workspace_id, id)'),
    ('lancamento_errado', 'falta a chave única (workspace_id, id)'),
    ('lancamento_errado', 'a chave lancamento_errado_convite_id_fkey não leva o ambiente'),
    ('item_sem_ambiente', 'a chave item_sem_ambiente_convite_id_fkey não leva o ambiente') $$,
  'cada desvio do padrão é apontado'
);
drop table public.conta_errada, public.lancamento_errado, public.item_sem_ambiente;

-- A receita na prática: duas tabelas fictícias, com as mesmas peças que as financeiras terão.
create table public.conta_exemplo (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  deleted_at timestamptz,
  unique (workspace_id, id)
);
create table public.lancamento_exemplo (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  conta_id uuid not null,
  deleted_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, conta_id) references public.conta_exemplo (workspace_id, id) on delete restrict
);
select is_empty('select * from problemas', 'tabelas feitas com a receita passam');

create function pg_temp.id(sufixo text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(sufixo, 12, '0'))::uuid;
$$;
insert into auth.users (id, email) values (pg_temp.id('a'), 'ana@exemplo.test'), (pg_temp.id('b'), 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, nome) values (pg_temp.id('a'), 'Ana Fictícia'), (pg_temp.id('b'), 'Bruno Fictício');
insert into public.workspaces (id, nome, owner_id) values
  (pg_temp.id('1'), 'Casa Fictícia', pg_temp.id('a')), (pg_temp.id('2'), 'Sítio Fictício', pg_temp.id('b'));
insert into public.workspace_members (workspace_id, user_id, role) values
  (pg_temp.id('1'), pg_temp.id('a'), 'proprietario'), (pg_temp.id('2'), pg_temp.id('b'), 'proprietario');
insert into public.conta_exemplo (id, workspace_id) values (pg_temp.id('c1'), pg_temp.id('1')), (pg_temp.id('c2'), pg_temp.id('2'));

select lives_ok(
  $$ insert into public.lancamento_exemplo (workspace_id, conta_id) values (pg_temp.id('1'), pg_temp.id('c1')) $$,
  'relação dentro do mesmo ambiente é aceita'
);
select throws_ok(comando, '23503', null, caso)
from (values
  ('lançamento de um ambiente não usa a conta de outro',
    $$ insert into public.lancamento_exemplo (workspace_id, conta_id) values (pg_temp.id('1'), pg_temp.id('c2')) $$),
  ('nem passa a usar depois', $$ update public.lancamento_exemplo set conta_id = pg_temp.id('c2') $$),
  ('nem muda de ambiente levando a conta', $$ update public.lancamento_exemplo set workspace_id = pg_temp.id('2') $$),
  ('conta com lançamento não muda de ambiente',
    $$ update public.conta_exemplo set workspace_id = pg_temp.id('2') where id = pg_temp.id('c1') $$),
  -- O mesmo, com as tabelas que já existem.
  ('proprietário de um ambiente precisa ser membro dele, não de outro',
    $$ update public.workspaces set owner_id = pg_temp.id('b') where id = pg_temp.id('1');
       set constraints all immediate $$)
) as t(caso, comando);

select throws_ok(
  $$ insert into public.lancamento_exemplo (workspace_id, conta_id) values (null, pg_temp.id('c1')) $$,
  '23502', null, 'linha sem ambiente é recusada'
);

select * from finish();

rollback;
