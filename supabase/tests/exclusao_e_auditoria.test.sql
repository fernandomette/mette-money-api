-- Card #74 (D35): nada é apagado de verdade e toda mudança tem autor.
-- As partes 1 e 2 olham o catálogo do PostgreSQL, então cobrem sozinhas cada tabela nova.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local client_min_messages = warning;

select plan(47);

create temp view tabelas as
  select c.oid, c.oid::regclass::text collate "default" as nome, c.relname
  from pg_class c
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p');

-- Gatilhos ligados e sem condição (`when`), que os faria valer só às vezes.
create temp view gatilhos as
  select t.tgrelid, t.tgname, t.tgtype::int as tipo, p.proname as funcao, t.tgargs
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  where t.tgenabled in ('O', 'A') and t.tgqual is null and p.pronamespace = 'private'::regnamespace;

-- Bits de `tgtype`: 1 = por linha, 2 = antes, 4 = insert, 8 = delete, 16 = update, 32 = truncate.
create temp view sem_bloqueio as
  select nome from tabelas where not exists (
    select from gatilhos
    where tgrelid = oid and funcao in ('recusar_exclusao', 'recusar_alteracao') and tipo & 43 = 42);

create temp view so_inclusao as
  select oid, relname from tabelas where exists (
    select from gatilhos where tgrelid = oid and funcao = 'recusar_alteracao' and tipo & 59 = 58);

create temp view sem_colunas as
  select nome, coluna
  from tabelas, (values
    ('created_at', 'timestamptz', true), ('updated_at', 'timestamptz', true), ('deleted_at', 'timestamptz', false),
    ('created_by', 'uuid', false), ('updated_by', 'uuid', false), ('deleted_by', 'uuid', false)
  ) as c (coluna, tipo, obrigatoria)
  where oid not in (select oid from so_inclusao) and not exists (
    select from pg_attribute
    where attrelid = oid and attname = coluna and atttypid = tipo::regtype and attnotnull = obrigatoria);

create temp view sem_gatilho as
  select nome, g.funcao
  from tabelas, (values ('registrar_autoria', 23), ('auditar', 21), ('set_updated_at', 19)) as g (funcao, tipo)
  where oid not in (select oid from so_inclusao) and not exists (
    select from gatilhos where tgrelid = oid and gatilhos.funcao = g.funcao and gatilhos.tipo = g.tipo);

-- 1. Toda tabela segue D35
select is_empty('select * from sem_bloqueio', 'toda tabela tem o gatilho que recusa DELETE e TRUNCATE');
select set_eq(
  'select relname::text from so_inclusao', array['audit_logs', 'security_events'],
  'só os dois históricos são de inclusão; o resto usa exclusão lógica'
);
select is_empty('select * from sem_colunas', 'toda tabela tem as datas e os autores');
select is_empty('select * from sem_gatilho', 'toda tabela tem os gatilhos de autoria, auditoria e updated_at');

-- Prova de que os testes acima pegam uma tabela futura que venha sem nada disso.
create table public.tabela_futura (id int primary key);
select results_eq('select nome from sem_bloqueio', array['tabela_futura'], 'tabela futura sem bloqueio é apontada');
select is((select count(*)::int from sem_colunas), 6, 'tabela futura sem as colunas é apontada');
select is((select count(*)::int from sem_gatilho), 3, 'tabela futura sem os gatilhos é apontada');
drop table public.tabela_futura;

-- Na prática, com o administrador do banco: devolve as tabelas que não recusaram.
create function pg_temp.nao_recusaram(comando text) returns setof text language plpgsql as $$
declare
  v_nome text;
begin
  for v_nome in select nome from tabelas loop
    begin
      execute format(comando, v_nome);
      return next v_nome;
    exception when others then
      if sqlerrm not in ('exclusao_proibida', 'historico_somente_inclusao') then
        return next v_nome || ': ' || sqlerrm;
      end if;
    end;
  end loop;
end;
$$;
select is_empty($$ select pg_temp.nao_recusaram('delete from %s') $$, 'DELETE é recusado em todas as tabelas');
select is_empty($$ select pg_temp.nao_recusaram('truncate %s cascade') $$, 'TRUNCATE é recusado em todas as tabelas');

select is_empty(
  $$
    select conrelid::regclass, conname from pg_constraint
    where contype = 'f' and connamespace in ('public'::regnamespace, 'private'::regnamespace)
      and (confdeltype not in ('a', 'r') or confupdtype not in ('a', 'r'))
  $$,
  'nenhuma chave estrangeira apaga ou altera linhas em cascata'
);
select ok(
  not has_parameter_privilege('app_backend', 'session_replication_role', 'set'),
  'app_backend não consegue desligar os gatilhos'
);

-- 2. O que a auditoria pode gravar
create temp view auditadas as
  select t.oid, t.nome,
    string_to_array(split_part(encode(g.tgargs, 'escape'), '\000', 1), ',') as chave,
    string_to_array(split_part(encode(g.tgargs, 'escape'), '\000', 2), ',') as permitidas
  from tabelas t join gatilhos g on g.tgrelid = t.oid and g.funcao = 'auditar';
select is_empty(
  $$
    select nome from auditadas where chave is distinct from (
      select array_agg(a.attname::text order by k.ordem)
      from pg_index i, unnest(i.indkey::int2[]) with ordinality as k (coluna, ordem), pg_attribute a
      where i.indrelid = oid and i.indisprimary and a.attrelid = oid and a.attnum = k.coluna)
  $$,
  'a auditoria identifica a linha pela chave primária'
);
select is_empty(
  $$
    select nome, coluna from auditadas, unnest(permitidas) as coluna
    where not exists (select from pg_attribute where attrelid = oid and attname = coluna and not attisdropped)
  $$,
  'toda coluna permitida existe'
);
-- Segredo e dado pessoal. Exceção nova só entra aqui de propósito, à vista de quem revisa.
select set_eq(
  $$
    select nome || '.' || coluna from auditadas, unnest(permitidas) as coluna
    where coluna ~ 'hash|token|secret|senha|password|credential|code|session|mail|nome|browser|telefone|documento'
  $$,
  array['companies.nome', 'workspaces.nome'],
  'nenhuma coluna de segredo ou dado pessoal é permitida, só o nome da companhia e o do ambiente'
);
-- As que o `app_backend` executa estão listadas em app_backend.test.sql.
select is_empty(
  $$
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and (not coalesce(p.proconfig, '{}') @> array['search_path=""']
        or exists (
          select from unnest(array['public', 'anon', 'authenticated', 'service_role']) as papel
          where has_function_privilege(papel, p.oid, 'execute')))
  $$,
  'toda função de private tem search_path fixo e nenhum papel da API a executa'
);

-- 3. Autoria. Usuários fictícios; o rollback do fim apaga tudo.
create function pg_temp.agir(letra text) returns void language sql as $$
  select set_config('request.jwt.claims',
    case when letra = '' then '' else format('{"sub":"00000000-0000-4000-8000-00000000000%s"}', letra) end, true);
$$;
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test', now());

select pg_temp.agir('a');
insert into public.profiles (auth_user_id, nome) values ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia');
select is(
  (select created_by from public.profiles where auth_user_id = '00000000-0000-4000-8000-00000000000a'),
  '00000000-0000-4000-8000-00000000000a', 'no cadastro, a pessoa é autora do próprio perfil'
);

select pg_temp.agir('');
insert into public.profiles (auth_user_id, nome, created_by) values
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício', '00000000-0000-4000-8000-00000000000a');
select results_eq(
  $$ select created_by, updated_by from public.profiles where auth_user_id = '00000000-0000-4000-8000-00000000000b' $$,
  $$ values (null::uuid, null::uuid) $$, 'sem usuário na transação, o autor fica vazio, mesmo se enviado'
);
select results_eq(
  $$ select actor_id, db_role from private.audit_logs where entidade_id = '00000000-0000-4000-8000-00000000000b' $$,
  $$ values (null::uuid, session_user::text collate "default") $$, 'sem usuário, a auditoria diz por qual usuário do banco a mudança entrou'
);

select pg_temp.agir('a');
select set_config('app.request_id', '00000000-0000-4000-8000-0000000000e1', true);
insert into public.companies (id, nome) values ('00000000-0000-4000-8000-0000000000f1', 'Família Fictícia');
insert into public.workspaces (id, nome, company_id, created_by, updated_by, deleted_by) values
  ('00000000-0000-4000-8000-000000000001', 'Casa Fictícia', '00000000-0000-4000-8000-0000000000f1',
   '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000b');
insert into public.workspace_members (workspace_id, user_id) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a');

create temp view autores as
  select right(created_by::text, 1) as criou, right(updated_by::text, 1) as alterou, right(deleted_by::text, 1) as apagou,
    deleted_at
  from public.workspaces where id = '00000000-0000-4000-8000-000000000001';
select results_eq('select * from autores', $$ values ('a', 'a', null::text, null::timestamptz) $$,
  'criar: o autor é quem está na sessão, não o enviado');

select pg_temp.agir('b');
update public.workspaces set nome = 'Casa Alterada', created_at = '2000-01-01',
  created_by = '00000000-0000-4000-8000-00000000000b', updated_by = '00000000-0000-4000-8000-00000000000a'
where id = '00000000-0000-4000-8000-000000000001';
select results_eq('select * from autores', $$ values ('a', 'b', null::text, null::timestamptz) $$,
  'alterar: muda só quem alterou; quem criou não se reescreve');
select is(
  (select created_at from public.workspaces where id = '00000000-0000-4000-8000-000000000001'),
  now(), 'a data de criação não se reescreve'
);

update public.workspaces set deleted_at = '2000-01-01', deleted_by = '00000000-0000-4000-8000-00000000000a'
where id = '00000000-0000-4000-8000-000000000001';
select results_eq('select * from autores', $$ values ('a', 'b', 'b', now()) $$,
  'apagar: autor e data são do servidor, não os enviados');

select pg_temp.agir('a');
update public.workspaces set deleted_at = '2000-01-01', deleted_by = null where id = '00000000-0000-4000-8000-000000000001';
select results_eq('select * from autores', $$ values ('a', 'a', 'b', now()) $$,
  'apagar de novo não troca quem apagou');

update public.workspaces set deleted_at = null where id = '00000000-0000-4000-8000-000000000001';
select results_eq('select * from autores', $$ values ('a', 'a', null::text, null::timestamptz) $$,
  'restaurar limpa a exclusão');

-- 4. Auditoria
select results_eq(
  $$ select acao, right(actor_id::text, 1), campos, antes ->> 'nome', depois ->> 'nome' from private.audit_logs
     where entidade = 'workspaces' and entidade_id = '00000000-0000-4000-8000-000000000001' order by created_at $$,
  $$ values
    ('criar', 'a', null::text[], null, 'Casa Fictícia'),
    ('alterar', 'b', array['nome'], 'Casa Fictícia', 'Casa Alterada'),
    ('apagar', 'b', array['deleted_at', 'deleted_by'], 'Casa Alterada', 'Casa Alterada'),
    ('alterar', 'a', '{}', 'Casa Alterada', 'Casa Alterada'),
    ('restaurar', 'a', array['deleted_at', 'deleted_by'], 'Casa Alterada', 'Casa Alterada') $$,
  'cada mudança fica registrada, com autor, antes e depois'
);
select is_empty(
  $$ select 1 from private.audit_logs where entidade = 'workspaces'
       and entidade_id = '00000000-0000-4000-8000-000000000001'
       and request_id is distinct from '00000000-0000-4000-8000-0000000000e1' $$,
  'o registro leva o request_id da chamada'
);
select is(
  (select count(*)::int from private.audit_logs where entidade = 'workspace_members'
     and entidade_id = '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-00000000000a'),
  1, 'chave primária composta identifica a linha com os dois ids'
);
select throws_ok(comando, 'P0001', 'historico_somente_inclusao', 'audit_logs não é ' || caso)
from (values
  ('alterada', 'update private.audit_logs set actor_id = null'),
  ('apagada', 'delete from private.audit_logs'),
  ('apagada com truncate', 'truncate private.audit_logs')
) as t(caso, comando);
select is_empty(
  $$
    select papel, permissao
    from unnest(array['anon', 'authenticated', 'service_role', 'app_backend']) as papel,
         unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permissao
    where has_table_privilege(papel, 'private.audit_logs', permissao)
  $$,
  'ninguém além do administrador do banco lê ou escreve em audit_logs'
);

-- 5. Sair da conta encerra a sessão do dispositivo
insert into auth.sessions (id, user_id) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-00000000000b');
insert into private.user_devices (id, user_id, nome, tipo, browser, credential_hash) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a',
   'Celular Fictício', 'celular', 'Navegador Fictício', private.hash_token('credencial'));
insert into private.device_sessions (id, user_id, device_id, session_id) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2');

-- O serviço de login não informa usuário.
select pg_temp.agir('');
delete from auth.sessions where id = '00000000-0000-4000-8000-0000000000a1';
select results_eq(
  $$ select right(id::text, 2), revoked_at from private.device_sessions
     where user_id = '00000000-0000-4000-8000-00000000000a' order by id $$,
  $$ values ('c1', now()), ('c2', null) $$, 'sair da conta encerra só a sessão que saiu e preserva a linha'
);
select results_eq(
  $$ select acao, campos, antes ->> 'revoked_at' is null, depois ->> 'revoked_at' is not null from private.audit_logs
     where entidade_id = '00000000-0000-4000-8000-0000000000c1' and acao <> 'criar' $$,
  $$ values ('alterar', array['revoked_at'], true, true) $$, 'o encerramento fica na auditoria'
);
select throws_ok(comando, codigo, mensagem, 'sessão: ' || caso)
from (values
  ('encerrada não reabre', 'P0001', 'sessao_encerrada',
    $$ update private.device_sessions set revoked_at = null where id = '00000000-0000-4000-8000-0000000000c1' $$),
  ('login que já saiu não é liberado de novo', '23503', 'sessao_inexistente',
    $$ insert into private.device_sessions (user_id, device_id, session_id) values ('00000000-0000-4000-8000-00000000000a',
       '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1') $$),
  ('login de outra pessoa é recusado', '23503', 'sessao_inexistente',
    $$ insert into private.device_sessions (user_id, device_id, session_id) values ('00000000-0000-4000-8000-00000000000a',
       '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1') $$),
  ('linha aberta não troca para login inexistente', '23503', 'sessao_inexistente',
    $$ update private.device_sessions set session_id = gen_random_uuid() where id = '00000000-0000-4000-8000-0000000000c2' $$),
  ('linha aberta não é apagada sem encerrar', '23514', null,
    $$ update private.device_sessions set deleted_at = now() where id = '00000000-0000-4000-8000-0000000000c2' $$),
  ('dispositivo não é apagado sem revogar', '23514', null,
    $$ update private.user_devices set deleted_at = now() where id = '00000000-0000-4000-8000-0000000000d1' $$)
) as t(caso, codigo, mensagem, comando);

-- 6. Linha apagada não vale, e segredo apagado não volta
insert into private.workspace_invitations (workspace_id, email, token_hash) values
  ('00000000-0000-4000-8000-000000000001', 'bruno@exemplo.test', private.hash_token('apagado'));
update private.workspace_invitations set deleted_at = now() where token_hash = private.hash_token('apagado');
select pg_temp.agir('b');
select throws_ok(
  $$ select private.aceitar_convite('apagado') $$, 'P0001', 'convite_invalido', 'convite apagado não é aceito'
);
select throws_ok(
  $$ insert into private.workspace_invitations (workspace_id, email, token_hash) values
     ('00000000-0000-4000-8000-000000000001', 'outra@exemplo.test', private.hash_token('apagado')) $$,
  '23505', null, 'token de convite apagado não é reaproveitado'
);
select lives_ok(
  $$ insert into private.workspace_invitations (workspace_id, email, token_hash) values
     ('00000000-0000-4000-8000-000000000001', 'bruno@exemplo.test', private.hash_token('novo')) $$,
  'convite apagado não impede um novo para o mesmo e-mail'
);
select throws_ok(comando || $$; select private.aceitar_convite('novo') $$, 'P0001', 'convite_invalido', caso)
from (values
  ('ambiente apagado não aceita convite', 'update public.workspaces set deleted_at = now()'),
  ('perfil apagado não aceita convite', 'update public.profiles set deleted_at = now()')
) as t(caso, comando);

-- 7. Nenhum segredo nem dado pessoal na auditoria, com uma linha de cada tabela que os guarda
insert into private.workspace_creation_grants (email, token_hash) values ('nova@exemplo.test', private.hash_token('autorizacao'));
insert into private.security_challenges (user_id, finalidade, code_hash, expires_at) values
  ('00000000-0000-4000-8000-00000000000b', 'novo_dispositivo', sha256('codigo'), now() + interval '1 minute');
update private.user_devices set credential_hash = private.hash_token('outra'), nome = 'Celular Novo Fictício'
where id = '00000000-0000-4000-8000-0000000000d1';
select results_eq(
  $$ select campos, antes = depois from private.audit_logs
     where entidade_id = '00000000-0000-4000-8000-0000000000d1' and acao = 'alterar' $$,
  $$ values (array['credential_hash', 'nome'], true) $$, 'coluna fora da lista: fica o nome dela, sem o valor'
);
select is_empty(
  $$
    select l.* from private.audit_logs l,
      (values ('apagado'), ('novo'), ('autorizacao'), ('codigo'), ('credencial'), ('outra')) as s (segredo)
    where l::text ilike '%' || encode(private.hash_token(segredo), 'hex') || '%'
       or l::text ~ '@exemplo|(Ana|Bruno|Celular|Navegador)[^"]* Fict'
  $$,
  'audit_logs não guarda hash, e-mail nem nome de pessoa ou aparelho'
);
select is(
  (select count(distinct entidade)::int from private.audit_logs where entidade in
    ('profiles', 'workspace_invitations', 'workspace_creation_grants', 'user_devices', 'device_sessions', 'security_challenges')),
  6, 'a conferência acima cobriu as tabelas com dado sensível'
);

select * from finish();

rollback;
