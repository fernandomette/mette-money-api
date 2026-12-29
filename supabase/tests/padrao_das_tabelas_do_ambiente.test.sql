-- Card #5: toda tabela com `workspace_id` segue o mesmo padrão. A receita está no AGENTS.md.
-- As regras olham o catálogo do PostgreSQL, então cobrem sozinhas cada tabela nova.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;

select plan(14);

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
  select conrelid::regclass::text, 'a chave ' || conname || ' não leva o ambiente' from chaves where not leva_o_ambiente
  union all
  select t.nome, 'a auditoria não guarda o ambiente' from tabelas t
  where oid <> 'public.workspaces'::regclass and not exists (
    select from pg_trigger g where g.tgrelid = t.oid and g.tgfoid = 'private.auditar'::regproc
      and 'workspace_id' = any (string_to_array(split_part(encode(g.tgargs, 'escape'), '\000', 2), ',')))
  union all
  select t.nome, format('a regra %s não confere o ambiente', p.polname)
  from tabelas t join pg_policy p on p.polrelid = t.oid,
       unnest(array[pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)]) as condicao
  -- A própria `workspaces` também usa a companhia: criar um ambiente e reativar um inativo.
  where condicao !~ (case when t.oid = 'public.workspaces'::regclass
    then 'ANY \(ARRAY\( SELECT private\.(ambientes_liberados|companhias_liberadas)\('
    else 'ANY \(ARRAY\( SELECT private\.ambientes_liberados\(' end)
  union all
  -- Nas outras, liberar pela companhia mostraria os dados de um ambiente inativo.
  select t.nome, format('a regra %s libera pela companhia, sem passar pelo ambiente', p.polname)
  from tabelas t join pg_policy p on p.polrelid = t.oid
  where t.oid <> 'public.workspaces'::regclass
    and concat(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) ~ 'companhias_liberadas'
  union all
  select t.nome, format('a regra %s mostra linha apagada', p.polname)
  from tabelas t join pg_policy p on p.polrelid = t.oid
  where p.polcmd in ('r', '*') and pg_get_expr(p.polqual, p.polrelid) !~ 'deleted_at IS NULL';

select is_empty('select * from problemas', 'toda tabela do ambiente segue o padrão');
select ok((select count(*) >= 3 from tabelas), 'a conferência encontrou as tabelas do ambiente');

-- Prova de que cada problema seria apontado em uma tabela futura.
create table public.conta_errada (id uuid primary key, workspace_id text, deleted_at timestamptz);
create policy sem_ambiente on public.conta_errada for select to app_backend using (id is not null);
create policy pela_companhia on public.conta_errada for update to app_backend
  using (id = any (array(select private.ambientes_liberados())) or id = any (array(select private.companhias_liberadas())));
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
    ('conta_errada', 'a auditoria não guarda o ambiente'),
    ('conta_errada', 'a regra sem_ambiente não confere o ambiente'),
    ('conta_errada', 'a regra sem_ambiente mostra linha apagada'),
    ('conta_errada', 'a regra pela_companhia libera pela companhia, sem passar pelo ambiente'),
    ('lancamento_errado', 'falta a chave única (workspace_id, id)'),
    ('lancamento_errado', 'a chave lancamento_errado_convite_id_fkey não leva o ambiente'),
    ('lancamento_errado', 'a auditoria não guarda o ambiente'),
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
create trigger auditar after insert or update on public.conta_exemplo
  for each row execute function private.auditar('id', 'workspace_id');
create trigger auditar after insert or update on public.lancamento_exemplo
  for each row execute function private.auditar('id', 'workspace_id,conta_id');
alter table public.conta_exemplo enable row level security;
create policy ler on public.conta_exemplo for select to app_backend
  using (workspace_id = any (array(select private.ambientes_liberados())) and (deleted_at is null or deleted_at = now()));
create policy criar on public.conta_exemplo for insert to app_backend
  with check (workspace_id = any (array(select private.ambientes_liberados())));
select is_empty('select * from problemas', 'tabelas feitas com a receita passam');

create function pg_temp.id(sufixo text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(sufixo, 12, '0'))::uuid;
$$;
insert into auth.users (id, email) values (pg_temp.id('a'), 'ana@exemplo.test'), (pg_temp.id('b'), 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, nome) values (pg_temp.id('a'), 'Ana Fictícia'), (pg_temp.id('b'), 'Bruno Fictício');
insert into public.companies (id, nome) values (pg_temp.id('f1'), 'Família Fictícia'), (pg_temp.id('f2'), 'Outra Fictícia');
insert into public.company_members (company_id, user_id, role) values
  (pg_temp.id('f1'), pg_temp.id('a'), 'administrador'), (pg_temp.id('f2'), pg_temp.id('b'), 'administrador');
insert into public.workspaces (id, nome, company_id) values
  (pg_temp.id('1'), 'Casa Fictícia', pg_temp.id('f1')), (pg_temp.id('2'), 'Sítio Fictício', pg_temp.id('f2'));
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
    $$ update public.conta_exemplo set workspace_id = pg_temp.id('2') where id = pg_temp.id('c1') $$)
) as t(caso, comando);

-- Com muitas linhas de outros ambientes, a regra ainda usa o índice (workspace_id, id).
grant app_backend to postgres with set true;
grant select, insert on public.conta_exemplo to app_backend;
insert into public.workspaces (id, nome, company_id)
  select pg_temp.id((1000 + n)::text), 'Casa Fictícia', pg_temp.id('f1') from generate_series(1, 100) as n;
alter table public.conta_exemplo disable trigger auditar;
insert into public.conta_exemplo (workspace_id)
  select pg_temp.id((1000 + n % 100 + 1)::text) from generate_series(1, 20000) as n;
analyze public.conta_exemplo;

create function pg_temp.plano() returns text language plpgsql as $$
declare
  v_linha text;
  v_plano text := '';
begin
  set local role app_backend;
  for v_linha in execute 'explain select * from public.conta_exemplo' loop
    v_plano := v_plano || v_linha || E'\n';
  end loop;
  reset role;
  return v_plano;
end;
$$;
select matches(pg_temp.plano(), 'Index Cond: \(workspace_id = ANY', 'a regra usa o índice que começa pelo ambiente');

-- Criar linha: o ambiente enviado só vale se for da pessoa.
insert into auth.sessions (id, user_id) values (pg_temp.id('5a'), pg_temp.id('a'));
insert into private.user_devices (id, user_id, nome, tipo, credential_hash, verified_at) values
  (pg_temp.id('da'), pg_temp.id('a'), 'Aparelho Fictício', 'celular', sha256('padrao'), now());
insert into private.device_sessions (user_id, device_id, session_id) values (pg_temp.id('a'), pg_temp.id('da'), pg_temp.id('5a'));
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('a'), 'session_id', pg_temp.id('5a'))::text, true);
create function pg_temp.criar_conta(ambiente text) returns void language plpgsql as $$
declare
  v_ambiente uuid := pg_temp.id(ambiente);
begin
  set local role app_backend;
  insert into public.conta_exemplo (workspace_id) values (v_ambiente);
  reset role;
end;
$$;
select lives_ok($$ select pg_temp.criar_conta('1') $$, 'cria linha no próprio ambiente');
select throws_ok($$ select pg_temp.criar_conta('2') $$, '42501',
  'new row violates row-level security policy for table "conta_exemplo"', 'não cria linha no ambiente de outra pessoa');

-- 101 ambientes da Ana, entre eles o 1; nenhum do Bruno.
create function pg_temp.contar_ambientes() returns text language plpgsql as $$
declare
  v_total text;
begin
  set local role app_backend;
  select count(distinct workspace_id) || ' ' || bool_or(workspace_id::text like '%000000000002') from public.conta_exemplo into v_total;
  reset role;
  return v_total;
end;
$$;
select is(pg_temp.contar_ambientes(), '101 false', 'sem filtro, a tabela nova só mostra os ambientes da pessoa');
select throws_ok(
  $$ insert into public.lancamento_exemplo (workspace_id, conta_id) values (null, pg_temp.id('c1')) $$,
  '23502', null, 'linha sem ambiente é recusada'
);

select * from finish();

rollback;
