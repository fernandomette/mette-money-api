-- Card #5 (T01): cada pessoa só alcança os próprios ambientes, com sessão aprovada.
-- As consultas rodam como `app_backend`, o usuário do backend, sem nenhum filtro de ambiente.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;
-- Só nesta transação: deixa o teste agir como o usuário do backend.
grant app_backend to postgres with set true;

select plan(49);

-- Ambientes: 1 é da Ana (a), 2 é do Bruno (b). Caio (c) é membro dos dois; Davi (d), admin do 1;
-- Mia (e), Master global sem vínculo; Fábio (f) foi removido do 1 ontem.
create function pg_temp.id(sufixo text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(sufixo, 12, '0'))::uuid;
$$;
grant execute on function pg_temp.id(text) to app_backend;
insert into auth.users (id, email) select pg_temp.id(l), l || '@exemplo.test' from unnest(array['a','b','c','d','e','f']) as l;
insert into public.profiles (auth_user_id, nome) select pg_temp.id(l), 'Pessoa Fictícia' from unnest(array['a','b','c','d','e','f']) as l;
insert into private.user_privileges (auth_user_id, is_admin) values (pg_temp.id('e'), true);
insert into public.workspaces (id, nome, owner_id) values
  (pg_temp.id('1'), 'Casa Fictícia', pg_temp.id('a')), (pg_temp.id('2'), 'Sítio Fictício', pg_temp.id('b'));
insert into public.workspace_members (workspace_id, user_id, role, deleted_at) values
  (pg_temp.id('1'), pg_temp.id('a'), 'proprietario', null), (pg_temp.id('2'), pg_temp.id('b'), 'proprietario', null),
  (pg_temp.id('1'), pg_temp.id('c'), 'membro', null), (pg_temp.id('2'), pg_temp.id('c'), 'membro', null),
  (pg_temp.id('1'), pg_temp.id('d'), 'admin', null), (pg_temp.id('1'), pg_temp.id('f'), 'membro', now() - interval '1 day');

-- Cada pessoa tem um dispositivo e uma sessão aprovada, com o id terminado em 5 e na letra dela.
insert into auth.sessions (id, user_id) select pg_temp.id('5' || l), pg_temp.id(l) from unnest(array['a','b','c','d','e','f']) as l;
insert into private.user_devices (id, user_id, nome, tipo, credential_hash, verified_at)
  select pg_temp.id('d' || l), pg_temp.id(l), 'Aparelho Fictício', 'celular', sha256(('isolamento' || l)::bytea), now()
  from unnest(array['a','b','c','d','e','f']) as l;
insert into private.device_sessions (user_id, device_id, session_id)
  select pg_temp.id(l), pg_temp.id('d' || l), pg_temp.id('5' || l) from unnest(array['a','b','c','d','e','f']) as l;
-- Outros logins do Caio: 6c nunca foi aprovado, 7c venceu ontem e 8c vence neste instante.
insert into auth.sessions (id, user_id) select pg_temp.id(s), pg_temp.id('c') from unnest(array['6c','7c','8c']) as s;
insert into private.device_sessions (user_id, device_id, session_id, created_at, expires_at) values
  (pg_temp.id('c'), pg_temp.id('dc'), pg_temp.id('7c'), now() - interval '20 days', now() - interval '1 day'),
  (pg_temp.id('c'), pg_temp.id('dc'), pg_temp.id('8c'), now() - interval '20 days', now());

-- Roda o comando como o backend, em nome da pessoa. O comando devolve um texto.
create function pg_temp.como(pessoa text, comando text, sessao text default null) returns text language plpgsql as $$
declare
  v_resultado text;
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.id(pessoa), 'session_id', pg_temp.id(coalesce(sessao, '5' || pessoa)))::text, true);
  set local role app_backend;
  execute comando into v_resultado;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_resultado;
end;
$$;

-- Ambientes que a pessoa enxerga, sem filtro. As duas tabelas precisam concordar.
create function pg_temp.enxerga(pessoa text, sessao text default null) returns text language sql as $$
  select pg_temp.como(pessoa, $c$
    select case when a.lista = v.lista then a.lista else format('ambientes %s, vínculos %s', a.lista, v.lista) end
    from (select coalesce(string_agg(right(id::text, 1), ',' order by id), 'nada') as lista from public.workspaces) a,
         (select coalesce(string_agg(distinct right(workspace_id::text, 1), ','), 'nada') as lista from public.workspace_members) v
  $c$, sessao);
$$;

-- Aplica uma mudança, vê o que a pessoa enxerga e desfaz a mudança.
create function pg_temp.enxerga_depois_de(mudanca text, pessoa text) returns text language plpgsql as $$
declare
  v_resultado text;
begin
  begin
    execute mudanca;
    v_resultado := pg_temp.enxerga(pessoa);
    raise exception 'desfazer';
  exception when raise_exception then
    if sqlerrm <> 'desfazer' then raise; end if;
  end;
  return v_resultado;
end;
$$;

-- 1. Quem enxerga o quê
select is(pg_temp.enxerga(pessoa), esperado, caso)
from (values
  ('a', '1', 'a proprietária do 1 só enxerga o 1'),
  ('b', '2', 'o proprietário do 2 só enxerga o 2'),
  ('c', '1,2', 'membro dos dois enxerga os dois'),
  ('e', 'nada', 'Master global sem vínculo não enxerga nenhum'),
  ('f', 'nada', 'membro removido não enxerga o ambiente')
) as t(pessoa, esperado, caso);
select is(
  pg_temp.como('a', $$ select string_agg(right(user_id::text, 1), ',' order by user_id) from public.workspace_members $$),
  'a,c,d', 'vínculo apagado não aparece para os outros membros'
);

-- 2. O que bloqueia, e até onde
select is(pg_temp.enxerga_depois_de(mudanca, pessoa), esperado, caso)
from (values
  ('c', '2', 'vínculo inativo bloqueia só aquele ambiente',
    $$ update public.workspace_members set status = 'inativo' where user_id = pg_temp.id('c') and workspace_id = pg_temp.id('1') $$),
  ('c', '2', 'vínculo apagado bloqueia só aquele ambiente',
    $$ update public.workspace_members set deleted_at = now() where user_id = pg_temp.id('c') and workspace_id = pg_temp.id('1') $$),
  ('a', '1', 'e não bloqueia os outros membros',
    $$ update public.workspace_members set status = 'inativo' where user_id = pg_temp.id('c') and workspace_id = pg_temp.id('1') $$),
  ('c', '2', 'ambiente inativo bloqueia o membro', $$ update public.workspaces set status = 'inativo' where id = pg_temp.id('1') $$),
  ('d', 'nada', 'ambiente inativo bloqueia o admin', $$ update public.workspaces set status = 'inativo' where id = pg_temp.id('1') $$),
  ('a', 'nada', 'ambiente inativo bloqueia a proprietária', $$ update public.workspaces set status = 'inativo' where id = pg_temp.id('1') $$),
  ('c', '2', 'ambiente apagado bloqueia o membro', $$ update public.workspaces set deleted_at = now() where id = pg_temp.id('1') $$),
  ('a', 'nada', 'ambiente apagado bloqueia a proprietária', $$ update public.workspaces set deleted_at = now() where id = pg_temp.id('1') $$),
  ('c', 'nada', 'perfil inativo bloqueia todos os ambientes', $$ update public.profiles set status = 'inativo' where auth_user_id = pg_temp.id('c') $$),
  ('c', 'nada', 'perfil apagado bloqueia todos os ambientes', $$ update public.profiles set deleted_at = now() where auth_user_id = pg_temp.id('c') $$),
  ('c', 'nada', 'sessão encerrada', $$ update private.device_sessions set revoked_at = now() where session_id = pg_temp.id('5c') $$),
  ('c', 'nada', 'sair da conta', $$ delete from auth.sessions where id = pg_temp.id('5c') $$),
  ('c', 'nada', 'dispositivo revogado', $$ update private.user_devices set revoked_at = now() where id = pg_temp.id('dc') $$),
  ('c', 'nada', 'dispositivo ainda não verificado', $$ update private.user_devices set verified_at = null where id = pg_temp.id('dc') $$)
) as t(pessoa, esperado, caso, mudanca);
select is(pg_temp.enxerga('c', sessao), 'nada', caso)
from (values
  ('6c', 'login sem aprovação'),
  ('7c', 'aprovação vencida'),
  ('8c', 'aprovação que vence neste instante'),
  ('5a', 'sessão aprovada de outra pessoa'),
  ('99', 'sessão que não existe')
) as t(sessao, caso);

create function pg_temp.sem_identidade(claims text) returns bigint language plpgsql as $$
declare
  v_linhas bigint;
begin
  perform set_config('request.jwt.claims', claims, true);
  set local role app_backend;
  select (select count(*) from public.workspaces) + (select count(*) from public.workspace_members)
    + (select count(*) from public.profiles) into v_linhas;
  reset role;
  return v_linhas;
end;
$$;
select is(pg_temp.sem_identidade(''), 0::bigint, 'transação sem usuário não lê nada');
select is(
  pg_temp.sem_identidade(json_build_object('session_id', pg_temp.id('5a'))::text), 0::bigint,
  'sessão aprovada sem usuário não lê nada'
);
select is(
  pg_temp.sem_identidade(json_build_object('sub', pg_temp.id('a'))::text), 1::bigint,
  'usuário sem sessão lê só o próprio perfil'
);
-- O backend só repassa sessão em formato válido. Se algo errado chegar aqui, a consulta falha inteira.
select throws_ok(
  format('select pg_temp.sem_identidade(%L)', json_build_object('sub', pg_temp.id('a'), 'session_id', 'invalida')),
  '22P02', null, 'sessão malformada derruba a consulta, sem devolver nada'
);

-- 3. O próprio perfil
select is(
  pg_temp.como('c', 'select string_agg(right(auth_user_id::text, 1), $$,$$) from public.profiles', '6c'), 'c',
  'login sem aprovação lê o próprio perfil, e só ele'
);
select is(
  pg_temp.como('c', $$ with u as (update public.profiles set nome = 'Outro' returning 1) select count(*) from u $$, sessao),
  esperado, caso
) from (values
  ('5c', '1', 'com sessão aprovada, altera o próprio nome'),
  ('6c', '0', 'login sem aprovação não altera o próprio nome')
) as t(sessao, esperado, caso);

update public.profiles set status = 'inativo' where auth_user_id = pg_temp.id('c');
select is(
  pg_temp.como('c', $$ with u as (update public.profiles set nome = 'Outro' returning 1) select count(*) from u $$),
  '0', 'conta inativa não altera o próprio nome'
);
update public.profiles set status = 'ativo' where auth_user_id = pg_temp.id('c');

-- 4. Quem altera os vínculos. Sem filtro nenhum: devolve ambiente/pessoa de cada linha alterada.
select is(
  pg_temp.como(pessoa, $$
    with u as (update public.workspace_members set status = status returning workspace_id, user_id)
    select coalesce(string_agg(right(workspace_id::text, 1) || '/' || right(user_id::text, 1), ',' order by workspace_id, user_id), 'nada') from u
  $$, sessao),
  esperado, caso
) from (values
  ('a', null, '1/c,1/d', 'proprietária: os do próprio ambiente, menos o dela e o apagado'),
  ('d', null, '1/c,1/d', 'admin: os do próprio ambiente, menos o da proprietária'),
  ('b', null, '2/c', 'proprietário do 2: só os do 2'),
  ('c', null, 'nada', 'membro comum: nenhum'),
  ('e', null, 'nada', 'Master global sem vínculo: nenhum'),
  ('d', '99', 'nada', 'admin sem sessão aprovada: nenhum')
) as t(pessoa, sessao, esperado, caso);

-- A mensagem diz o que barrou: sem ela, uma recusa por outro motivo passaria por acerto.
select throws_ok(format('select pg_temp.como(%L, %L)', 'a', comando), '42501', 'permission denied for ' || barrou, caso)
from (values
  ('nem a proprietária troca papel', 'table workspace_members', $$ update public.workspace_members set role = 'admin' $$),
  ('nem leva um vínculo para outro ambiente', 'table workspace_members', $$ update public.workspace_members set workspace_id = pg_temp.id('2') $$),
  ('nem cria vínculo', 'table workspace_members', $$ insert into public.workspace_members (workspace_id, user_id) values (pg_temp.id('2'), pg_temp.id('a')) $$),
  ('nem cria ambiente', 'table workspaces', $$ insert into public.workspaces (nome, owner_id) values ('X', pg_temp.id('a')) $$),
  ('nem altera ambiente', 'table workspaces', $$ update public.workspaces set nome = 'X' $$),
  ('nem apaga de verdade', 'table workspace_members', $$ delete from public.workspace_members $$),
  ('nem chama direto a função que decide o acesso', 'schema private', $$ select private.ambientes_liberados() $$)
) as t(caso, barrou, comando);

-- Com WHERE e RETURNING, o caso em que o PostgreSQL também aplica a regra de leitura à linha apagada.
select is(
  pg_temp.como('d', $$
    with u as (update public.workspace_members set deleted_at = now() where user_id = pg_temp.id('c') returning deleted_by)
    select string_agg(right(deleted_by::text, 1), ',') from u
  $$),
  'd', 'admin remove um membro com exclusão lógica'
);

-- Sem WHERE nem RETURNING, a regra de leitura não entra: quem barra é a de alteração.
create function pg_temp.restaurar_tudo(pessoa text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', pg_temp.id(pessoa), 'session_id', pg_temp.id('5' || pessoa))::text, true);
  set local role app_backend;
  update public.workspace_members set deleted_at = null;
  reset role;
end;
$$;
select pg_temp.restaurar_tudo('a');
select isnt(
  (select deleted_at from public.workspace_members where user_id = pg_temp.id('f')), null,
  'vínculo apagado não é restaurado pelo backend'
);

-- 5. A conferência roda uma vez por consulta, não uma por linha: o plano a resolve antes (InitPlan) e
-- nunca dentro da leitura da tabela (SubPlan).
create function pg_temp.plano() returns text language plpgsql as $$
declare
  v_linha text;
  v_plano text := '';
begin
  set local role app_backend;
  for v_linha in execute 'explain select * from public.workspace_members' loop
    v_plano := v_plano || v_linha || E'\n';
  end loop;
  reset role;
  return v_plano;
end;
$$;
select ok(p ~ 'InitPlan' and p !~ 'SubPlan', 'a conferência do ambiente roda uma vez por consulta')
from pg_temp.plano() as p;

select * from finish();

rollback;
