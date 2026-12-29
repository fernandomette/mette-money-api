-- Card #79 (D36; T33, T34 e a parte do T35 que é do banco): o papel é da companhia, e uma companhia não
-- enxerga outra. As consultas rodam como `app_backend`, sem nenhum filtro.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;
-- Só nesta transação: deixa o teste agir como o usuário do backend.
grant app_backend to postgres with set true;

select plan(94);

create function pg_temp.id(sufixo text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(sufixo, 12, '0'))::uuid;
$$;
-- Quem está agindo. Vazio = ninguém, como numa tarefa administrativa direto no banco.
create function pg_temp.agir(pessoa text) returns void language sql as $$
  select set_config('request.jwt.claims', case when pessoa = '' then '' else
    json_build_object('sub', pg_temp.id(pessoa), 'session_id', pg_temp.id('5' || pessoa))::text end, true);
$$;
grant execute on function pg_temp.id(text) to app_backend;

-- | Companhia | Administradores | Membros               | Ambientes (quem criou)          |
-- | f1        | Ana, Davi       | Caio (só o 1), Fábio (nenhum) | 1 (Ana), 2 (Davi)       |
-- | f2        | Bruno           | Ana (só o 3)          | 3 (Bruno), 4 (Bruno)            |
-- | f3        | Mia, a Master   |                       | 5 (Mia)                         |
insert into auth.users (id, email, email_confirmed_at)
  select pg_temp.id(l), l || '@exemplo.test', now() from unnest(array['a','b','c','d','e','f']) as l;
insert into public.profiles (auth_user_id, nome)
  select pg_temp.id(l), 'Pessoa Fictícia' from unnest(array['a','b','c','d','e','f']) as l;
insert into private.user_privileges (auth_user_id, is_admin) values (pg_temp.id('e'), true);
insert into auth.sessions (id, user_id) select pg_temp.id('5' || l), pg_temp.id(l) from unnest(array['a','b','c','d','e','f']) as l;
insert into private.user_devices (id, user_id, nome, tipo, credential_hash, verified_at)
  select pg_temp.id('d' || l), pg_temp.id(l), 'Aparelho Fictício', 'celular', sha256(('companhias' || l)::bytea), now()
  from unnest(array['a','b','c','d','e','f']) as l;
insert into private.device_sessions (user_id, device_id, session_id)
  select pg_temp.id(l), pg_temp.id('d' || l), pg_temp.id('5' || l) from unnest(array['a','b','c','d','e','f']) as l;

insert into public.companies (id, nome) values (pg_temp.id('f1'), 'Família Fictícia'), (pg_temp.id('f2'), 'Outra Fictícia');
insert into public.company_members (company_id, user_id, role) values
  (pg_temp.id('f1'), pg_temp.id('a'), 'administrador'), (pg_temp.id('f1'), pg_temp.id('d'), 'administrador'),
  (pg_temp.id('f1'), pg_temp.id('c'), 'membro'), (pg_temp.id('f1'), pg_temp.id('f'), 'membro'),
  (pg_temp.id('f2'), pg_temp.id('b'), 'administrador'), (pg_temp.id('f2'), pg_temp.id('a'), 'membro');
select pg_temp.agir('e');
insert into public.companies (id, nome) values (pg_temp.id('f3'), 'Companhia da Master');
select lives_ok(
  $$ insert into public.company_members (company_id, user_id, role) values (pg_temp.id('f3'), pg_temp.id('e'), 'administrador') $$,
  'Master administra a companhia que ele mesmo criou'
);
insert into public.workspaces (id, nome, company_id) values (pg_temp.id('5'), 'Conta da Master', pg_temp.id('f3'));
select pg_temp.agir('a');
insert into public.workspaces (id, nome, company_id) values (pg_temp.id('1'), 'Casa Fictícia', pg_temp.id('f1'));
select pg_temp.agir('d');
insert into public.workspaces (id, nome, company_id) values (pg_temp.id('2'), 'Viagens Fictícias', pg_temp.id('f1'));
select pg_temp.agir('b');
insert into public.workspaces (id, nome, company_id) values
  (pg_temp.id('3'), 'Sítio Fictício', pg_temp.id('f2')), (pg_temp.id('4'), 'Reserva Fictícia', pg_temp.id('f2'));
select pg_temp.agir('');
insert into public.workspaces (id, nome, company_id, deleted_at) values
  (pg_temp.id('9'), 'Apagado Fictício', pg_temp.id('f1'), now() - interval '1 day');
-- O papel antigo, do ambiente, não vale mais nada: Caio era "proprietário" do 1.
insert into public.workspace_members (workspace_id, user_id, role) values
  (pg_temp.id('1'), pg_temp.id('c'), 'proprietario'), (pg_temp.id('3'), pg_temp.id('a'), 'membro');

-- Uma tabela financeira fictícia, feita com a receita do AGENTS.md, com uma conta em cada ambiente.
create table public.conta_exemplo (workspace_id uuid not null, saldo bigint not null default 100, deleted_at timestamptz);
alter table public.conta_exemplo enable row level security;
create policy ler on public.conta_exemplo for select to app_backend
  using (workspace_id = any (array(select private.ambientes_liberados())) and (deleted_at is null or deleted_at = now()));
create policy alterar on public.conta_exemplo for update to app_backend
  using (workspace_id = any (array(select private.ambientes_liberados())) and deleted_at is null)
  with check (workspace_id = any (array(select private.ambientes_liberados())));
grant select, update on public.conta_exemplo to app_backend;
insert into public.conta_exemplo (workspace_id) select id from public.workspaces where id between pg_temp.id('1') and pg_temp.id('9');

-- Roda o comando como o backend, em nome da pessoa. O comando devolve um texto.
create function pg_temp.como(pessoa text, comando text) returns text language plpgsql as $$
declare
  v_resultado text;
begin
  perform pg_temp.agir(pessoa);
  set local role app_backend;
  execute comando into v_resultado;
  reset role;
  perform pg_temp.agir('');
  return v_resultado;
end;
$$;
-- Ambientes cujos dados financeiros a pessoa lê.
create function pg_temp.usa(pessoa text) returns text language sql as $$
  select pg_temp.como(pessoa, $c$
    select coalesce(string_agg(right(workspace_id::text, 1), ',' order by workspace_id), 'nada') from public.conta_exemplo $c$);
$$;
-- Aplica uma mudança, vê os dados que a pessoa lê e desfaz a mudança.
create function pg_temp.usa_depois_de(mudanca text, pessoa text) returns text language plpgsql as $$
declare
  v_resultado text;
begin
  begin
    execute mudanca;
    v_resultado := pg_temp.usa(pessoa);
    raise exception 'desfazer';
  exception when raise_exception then
    if sqlerrm <> 'desfazer' then raise; end if;
  end;
  return v_resultado;
end;
$$;

-- 1. Quem alcança o quê, sem filtro
select is(pg_temp.usa(pessoa), esperado, caso)
from (values
  ('d', '1,2', 'administrador alcança todos os ambientes da companhia, sem vínculo com eles'),
  ('b', '3,4', 'T33: administrador de uma companhia não lê os dados da outra'),
  ('a', '1,2,3', 'administradora em uma e membro na outra: tudo da primeira, só o liberado da segunda'),
  ('c', '1', 'T34: membro não lê o ambiente que não foi liberado, na própria companhia'),
  ('f', 'nada', 'membro sem ambiente liberado não lê nenhum'),
  ('e', '5', 'T35: Master só lê os dados da companhia dele')
) as t(pessoa, esperado, caso);
select is(
  pg_temp.como(pessoa, $$ select coalesce(string_agg(right(id::text, 1), ',' order by id), 'nada') from public.workspaces $$),
  esperado, 'ambientes na lista: ' || caso
) from (values
  ('a', '1,2,3', 'os que a administradora usa, sem o apagado'), ('b', '3,4', 'só os da própria companhia'),
  ('c', '1', 'só o liberado'), ('f', 'nada', 'nenhum'), ('e', '5', 'Master só vê o dele')
) as t(pessoa, esperado, caso);
select is(
  pg_temp.como(pessoa, $$ select string_agg(right(id::text, 2), ',' order by id) from public.companies $$),
  esperado, 'companhias na lista: ' || caso
) from (values
  ('a', 'f1,f2', 'as duas em que participa'), ('b', 'f2', 'não aparece a de outra pessoa'),
  ('f', 'f1', 'membro sem ambiente vê a própria companhia'), ('e', 'f3', 'Master só vê a dele')
) as t(pessoa, esperado, caso);
select is(
  pg_temp.como(pessoa, $$ select string_agg(right(company_id::text, 2) || '/' || right(user_id::text, 1), ',' order by company_id, user_id)
    from public.company_members $$),
  esperado, 'vínculos com a companhia: ' || caso
) from (values
  ('a', 'f1/a,f1/c,f1/d,f1/f,f2/a', 'todos onde administra, só o próprio onde é membro'),
  ('b', 'f2/a,f2/b', 'administrador não vê os da outra'),
  ('c', 'f1/c', 'membro só vê o próprio'),
  ('e', 'f3/e', 'Master só vê o da companhia dele')
) as t(pessoa, esperado, caso);

-- 2. Quem altera o quê, sem filtro. Cada comando devolve as linhas alteradas.
select is(pg_temp.como(pessoa, $$
    with u as (update public.conta_exemplo set saldo = saldo returning workspace_id)
    select coalesce(string_agg(right(workspace_id::text, 1), ',' order by workspace_id), 'nada') from u $$),
  esperado, 'alterar dados: ' || caso)
from (values
  ('b', '3,4', 'T33: administrador não altera os da outra companhia'), ('c', '1', 'T34: membro, só do ambiente liberado'),
  ('e', '5', 'T35: Master, só os dele')
) as t(pessoa, esperado, caso);
select is(pg_temp.como(pessoa, $$
    with u as (update public.company_members set status = status returning company_id, user_id)
    select coalesce(string_agg(right(company_id::text, 2) || '/' || right(user_id::text, 1), ',' order by company_id, user_id), 'nada') from u $$),
  esperado, 'alterar vínculos com a companhia: ' || caso)
from (values
  ('a', 'f1/a,f1/c,f1/d,f1/f', 'só onde é administradora, inclusive o de outro administrador'),
  ('b', 'f2/a,f2/b', 'T33: só os da própria'),
  ('c', 'nada', 'membro, nenhum'),
  ('e', 'f3/e', 'Master, nenhum da companhia alheia')
) as t(pessoa, esperado, caso);
select is(pg_temp.como(pessoa, $$
    with u as (update public.workspace_members set status = status returning workspace_id, user_id)
    select coalesce(string_agg(right(workspace_id::text, 1) || '/' || right(user_id::text, 1), ',' order by workspace_id, user_id), 'nada') from u $$),
  esperado, 'definir os ambientes do membro: ' || caso)
from (values
  ('d', '1/c', 'administrador, os da companhia dele'), ('b', '3/a', 'T33: não os da outra'),
  ('a', '1/c', 'não onde é só membro'), ('c', 'nada', 'nem quem tem o papel antigo de proprietário')
) as t(pessoa, esperado, caso);
select is(pg_temp.como(pessoa, $$
    with u as (update public.workspaces set status = status returning id)
    select coalesce(string_agg(right(id::text, 1), ',' order by id), 'nada') from u $$),
  esperado, 'ativar ou desativar ambiente: ' || caso)
from (values
  ('a', '1', 'administradora, só o que ela criou'), ('d', '2', 'o outro administrador, só o dele'),
  ('b', '3,4', 'T33: não os da outra companhia'), ('c', 'nada', 'membro, nenhum'), ('e', '5', 'Master, por esta regra, só o dele')
) as t(pessoa, esperado, caso);

-- 3. Criar ambiente. Com RETURNING, que também passa pela regra de leitura.
select is(
  pg_temp.como('d', $$ insert into public.workspaces (nome, company_id) values ('Novo Fictício', pg_temp.id('f1'))
    returning right(created_by::text, 1) || ' ' || status || ' ' || coalesce(owner_id::text, 'sem dono') $$),
  'd ativo sem dono', 'administrador cria ambiente na própria companhia, e o banco registra que foi ele'
);
-- Aqui sem RETURNING: com ele, a regra de leitura recusaria com a mesma mensagem e esconderia uma falha.
create function pg_temp.criar_ambiente(pessoa text, companhia text) returns void language plpgsql as $$
begin
  perform pg_temp.agir(pessoa);
  set local role app_backend;
  insert into public.workspaces (nome, company_id) values ('X', pg_temp.id(companhia));
  reset role;
  perform pg_temp.agir('');
end;
$$;
select throws_ok(
  format('select pg_temp.criar_ambiente(%L, %L)', pessoa, companhia),
  '42501', 'new row violates row-level security policy for table "workspaces"', 'não cria ambiente: ' || caso)
from (values
  ('b', 'f1', 'T33: administrador, na companhia de outra pessoa'), ('a', 'f2', 'administradora em outra, onde é só membro'),
  ('c', 'f1', 'membro'), ('e', 'f1', 'Master, na companhia de outra pessoa')
) as t(pessoa, companhia, caso);
select throws_ok(format('select pg_temp.como(%L, %L)', 'a', comando), '42501', 'permission denied for table ' || tabela, 'administradora não ' || caso)
from (values
  ('troca papel', 'company_members', $$ update public.company_members set role = 'administrador' $$),
  ('leva vínculo para outra companhia', 'company_members', $$ update public.company_members set company_id = pg_temp.id('f2') $$),
  ('cria vínculo com a companhia', 'company_members',
    $$ insert into public.company_members (company_id, user_id) values (pg_temp.id('f2'), pg_temp.id('c')) $$),
  ('renomeia a companhia', 'companies', $$ update public.companies set nome = 'X' $$),
  ('desativa a companhia', 'companies', $$ update public.companies set status = 'inativo' $$),
  ('cria companhia', 'companies', $$ insert into public.companies (nome) values ('X') $$),
  ('leva ambiente para outra companhia', 'workspaces', $$ update public.workspaces set company_id = pg_temp.id('f2') $$),
  ('diz que o Master não desativou', 'workspaces', $$ update public.workspaces set inativado_pelo_master = false $$),
  ('diz quem criou o ambiente', 'workspaces', $$ insert into public.workspaces (nome, company_id, created_by)
    values ('X', pg_temp.id('f1'), pg_temp.id('a')) $$)
) as t(caso, tabela, comando);

-- 4. O que bloqueia, e até onde
select is(pg_temp.usa_depois_de(mudanca, pessoa), esperado, caso)
from (values
  ('a', '3', 'companhia inativa bloqueia todos os ambientes dela, e só os dela', $$ update public.companies set status = 'inativo' where id = pg_temp.id('f1') $$),
  ('c', 'nada', 'companhia inativa bloqueia também o membro', $$ update public.companies set status = 'inativo' where id = pg_temp.id('f1') $$),
  ('a', '3', 'companhia apagada bloqueia todos os ambientes dela', $$ update public.companies set deleted_at = now() where id = pg_temp.id('f1') $$),
  ('a', '3', 'vínculo inativo com a companhia bloqueia só aquela', $$ update public.company_members set status = 'inativo'
    where company_id = pg_temp.id('f1') and user_id = pg_temp.id('a') $$),
  ('c', 'nada', 'membro retirado da companhia perde os ambientes liberados', $$ update public.company_members set deleted_at = now()
    where user_id = pg_temp.id('c') $$),
  ('d', '1', 'ambiente inativo bloqueia os dados até para o administrador', $$ update public.workspaces set status = 'inativo' where id = pg_temp.id('2') $$),
  ('d', 'nada', 'administrador que vira membro só alcança o que for liberado', $$ update public.company_members set role = 'membro' where user_id = pg_temp.id('d') $$),
  ('b', '3,4', 'vínculo com o ambiente, sem vínculo com a companhia, não dá acesso',
    $$ insert into public.workspace_members (workspace_id, user_id) values (pg_temp.id('1'), pg_temp.id('b')) $$)
) as t(pessoa, esperado, caso, mudanca);

-- 5. Desativar e reativar
create function pg_temp.mudar(pessoa text, situacao text) returns text language sql as $$
  select pg_temp.como(pessoa, format($c$
    with u as (update public.workspaces set status = %L where id = pg_temp.id('1') returning inativado_por, inativado_pelo_master)
    select coalesce((select coalesce(right(inativado_por::text, 1), 'ninguém') || ' ' || inativado_pelo_master from u), 'nenhuma linha') $c$, situacao));
$$;
-- O painel do Master ainda não existe. Aqui, a mudança dele é feita direto no banco, em nome dele.
create function pg_temp.mudar_pelo_banco(pessoa text, situacao text, marca boolean default null) returns void language plpgsql as $$
begin
  perform pg_temp.agir(pessoa);
  update public.workspaces set status = situacao, inativado_pelo_master = coalesce(marca, inativado_pelo_master)
  where id = pg_temp.id('1');
  perform pg_temp.agir('');
end;
$$;
create temp view situacao as
  select status || ' ' || coalesce(right(inativado_por::text, 1), 'ninguém') || ' ' || inativado_pelo_master as como_esta
  from public.workspaces where id = pg_temp.id('1');

select is(pg_temp.mudar('d', 'inativo'), 'nenhuma linha', 'administrador não desativa ambiente criado por outro');
select is(pg_temp.mudar('a', 'inativo'), 'a false', 'quem criou desativa, e o banco guarda quem foi');
select is(pg_temp.usa('c'), 'nada', 'o membro perde o ambiente na consulta seguinte');
select is(pg_temp.mudar('d', 'ativo'), 'nenhuma linha', 'outro administrador não reativa');
select is(pg_temp.mudar('a', 'ativo'), 'ninguém false', 'quem criou e desativou reativa');

select pg_temp.mudar_pelo_banco('e', 'inativo', false);
select is((select como_esta from situacao), 'inativo e true', 'desativado pelo Master: o banco marca, mesmo se o comando disser que não');
select throws_ok($$ select pg_temp.mudar('a', 'ativo') $$, '42501', 'ambiente_inativado_pelo_master',
  'administradora não reativa o que o Master desativou, nem sendo ela quem criou');
select pg_temp.mudar_pelo_banco('a', 'inativo', false);
select is((select como_esta from situacao), 'inativo e true', 'a marca não sai sem reativar');
select lives_ok($$ select pg_temp.mudar_pelo_banco('e', 'ativo') $$, 'Master reativa');
select is((select como_esta from situacao), 'ativo ninguém false', 'e a marca sai');

select pg_temp.mudar_pelo_banco('', 'inativo');
select throws_ok($$ select pg_temp.mudar('a', 'ativo') $$, '42501', 'ambiente_inativado_pelo_master',
  'desativado direto no banco, sem usuário, também só volta pelo Master');
select pg_temp.mudar_pelo_banco('', 'ativo');
select pg_temp.mudar_pelo_banco('d', 'inativo');
select is((select como_esta from situacao), 'inativo d true',
  'por qualquer outro caminho, só a desativação de quem criou deixa o ambiente ser reativado por ele');
select pg_temp.mudar_pelo_banco('', 'ativo');
select is(
  pg_temp.como('e', $$ with u as (update public.workspaces set status = 'inativo' returning inativado_pelo_master) select string_agg(u::text, ',') from u $$),
  '(f)', 'na própria companhia, o Master age como administrador comum'
);
select results_eq(
  $$ select campos, depois ->> 'inativado_pelo_master' from private.audit_logs
     where entidade = 'workspaces' and entidade_id = pg_temp.id('1')::text and actor_id = pg_temp.id('e') and depois ->> 'status' = 'inativo' $$,
  $$ values (array['inativado_pelo_master', 'inativado_por', 'status'], 'true') $$, 'a auditoria mostra que foi o Master'
);

-- 6. O Master não entra sozinho na companhia de outra pessoa (T35)
create function pg_temp.pelo_banco(pessoa text, comando text) returns void language plpgsql as $$
begin
  perform pg_temp.agir(pessoa);
  execute comando;
  perform pg_temp.agir('');
end;
$$;
create function pg_temp.convidar(autor text, papel text, token text) returns void language sql as $$
  select pg_temp.pelo_banco(autor, format($c$ insert into private.workspace_invitations (workspace_id, email, role, token_hash)
    values (pg_temp.id('1'), 'e@exemplo.test', %L, private.hash_token(%L)) $c$, papel, token));
$$;
select throws_ok(format('select pg_temp.pelo_banco(%L, %L)', 'e', comando), '42501', 'master_sem_convite', 'T35: Master não ' || caso)
from (values
  ('se torna administrador da companhia alheia',
    $$ insert into public.company_members (company_id, user_id, role) values (pg_temp.id('f1'), pg_temp.id('e'), 'administrador') $$),
  ('entra nem como membro',
    $$ insert into public.company_members (company_id, user_id) values (pg_temp.id('f1'), pg_temp.id('e')) $$),
  ('toma para si o vínculo de outra pessoa',
    $$ update public.company_members set user_id = pg_temp.id('e') where company_id = pg_temp.id('f1') and user_id = pg_temp.id('d') $$),
  ('aceita convite feito por ele mesmo',
    $$ insert into private.workspace_invitations (workspace_id, email, role, token_hash)
         values (pg_temp.id('1'), 'e@exemplo.test', 'admin', private.hash_token('proprio'));
       select private.aceitar_convite('proprio') $$),
  ('volta sozinho à companhia que criou, depois que outra pessoa entrou nela',
    $$ insert into public.company_members (company_id, user_id, role) values (pg_temp.id('f3'), pg_temp.id('f'), 'administrador');
       update public.company_members set status = 'inativo' where company_id = pg_temp.id('f3') and user_id = pg_temp.id('e');
       update public.company_members set status = 'ativo' where company_id = pg_temp.id('f3') and user_id = pg_temp.id('e') $$)
) as t(caso, comando);
select lives_ok(
  $$ select pg_temp.pelo_banco('e', 'insert into public.company_members (company_id, user_id, role)
       values (pg_temp.id(''f2''), pg_temp.id(''f''), ''administrador'')') $$,
  'Master torna outra pessoa administradora'
);

select pg_temp.convidar('c', 'admin', 'de-membro');
select throws_ok($$ select pg_temp.pelo_banco('e', 'select private.aceitar_convite(''de-membro'')') $$,
  '42501', 'master_sem_convite', 'T35: convite que não veio de um administrador não serve');
update private.workspace_invitations set status = 'revogado' where status = 'pendente';
select pg_temp.convidar('a', 'membro', 'de-administradora');
select lives_ok($$ select pg_temp.pelo_banco('e', 'select private.aceitar_convite(''de-administradora'')') $$,
  'convidado por uma administradora, o Master entra');
select is(pg_temp.usa('e'), '1', 'e alcança só o que o convite liberou');
select throws_ok(
  format('select pg_temp.pelo_banco(%L, %L)', 'e', $$ update public.company_members set role = 'administrador' where user_id = pg_temp.id('e') $$),
  '42501', 'master_sem_convite', 'T35: Master convidado como membro não se promove a administrador'
);
-- `now()` não anda dentro da transação: o aceite de ontem é simulado na data do convite, sem os gatilhos.
alter table private.workspace_invitations disable trigger user;
update private.workspace_invitations set updated_at = now() - interval '1 day' where status = 'aceito';
alter table private.workspace_invitations enable trigger user;
select throws_ok(
  format('select pg_temp.pelo_banco(%L, %L)', 'e', $$
    update public.company_members set status = 'inativo' where user_id = pg_temp.id('e') and company_id = pg_temp.id('f1');
    update public.company_members set status = 'ativo' where user_id = pg_temp.id('e') and company_id = pg_temp.id('f1') $$),
  '42501', 'master_sem_convite', 'T35: Master retirado da companhia não volta com o convite antigo'
);

-- 7. Retirar administradores, inclusive o último
create function pg_temp.retirar(quem text, de text) returns text language sql as $$
  select pg_temp.como(quem, format($c$
    with u as (update public.company_members set deleted_at = now() where user_id = pg_temp.id(%L) and company_id = pg_temp.id('f1') returning deleted_by)
    select coalesce(string_agg(right(deleted_by::text, 1), ','), 'nenhuma linha') from u $c$, de));
$$;
select is(pg_temp.retirar('c', 'd'), 'nenhuma linha', 'membro não retira administrador');
select is(pg_temp.retirar('a', 'd'), 'a', 'administradora retira outro administrador');
select is(pg_temp.usa('d'), 'nada', 'que perde o acesso na consulta seguinte');
select is(pg_temp.retirar('a', 'a'), 'a', 'o último administrador também pode sair');
select is(pg_temp.usa('a'), '3', 'e mantém só o que tem na outra companhia');
select is(pg_temp.usa('c'), '1', 'companhia sem administrador: o membro continua no ambiente liberado, e só nele');
select throws_ok(
  $$ select pg_temp.criar_ambiente('a', 'f1') $$,
  '42501', 'new row violates row-level security policy for table "workspaces"', 'quem saiu não cria mais ambiente'
);
select is(pg_temp.mudar('a', 'inativo'), 'nenhuma linha', 'nem desativa o que tinha criado');

-- 8. As funções de acesso rodam uma vez por consulta (InitPlan), nunca uma por linha (SubPlan)
create function pg_temp.plano(tabela text) returns text language plpgsql as $$
declare
  v_linha text;
  v_plano text := '';
begin
  set local role app_backend;
  for v_linha in execute 'explain select * from public.' || tabela loop
    v_plano := v_plano || v_linha || E'\n';
  end loop;
  reset role;
  return v_plano;
end;
$$;
select ok(p ~ 'InitPlan' and p !~ 'SubPlan', 'conferência única por consulta em ' || tabela)
from unnest(array['companies', 'company_members', 'workspaces']) as tabela, pg_temp.plano(tabela) as p;

select * from finish();

rollback;
