-- T05: convite reutilizado ou com e-mail divergente. Esperado: negado, sem criar vínculo.
-- Também cobre o acesso negado às quatro tabelas e a coerência entre `owner_id` e o proprietário.
-- Dois aceites ao mesmo tempo precisam de duas conexões: ver tests/integracao/convites.test.ts.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(67);

-- Usuários fictícios. O rollback do fim apaga tudo. Caio não confirmou o e-mail; Dora está inativa.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test', now()),
  ('00000000-0000-4000-8000-00000000000c', 'caio@exemplo.test', null),
  ('00000000-0000-4000-8000-00000000000d', 'dora@exemplo.test', now());
insert into public.profiles (auth_user_id, nome, status) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia', 'ativo'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício', 'ativo'),
  ('00000000-0000-4000-8000-00000000000c', 'Caio Fictício', 'ativo'),
  ('00000000-0000-4000-8000-00000000000d', 'Dora Fictícia', 'inativo');

-- Ambiente 1 (ativo) e ambiente 2 (inativo), os dois da Ana.
insert into public.workspaces (id, nome, owner_id, status) values
  ('00000000-0000-4000-8000-000000000001', 'Casa Fictícia', '00000000-0000-4000-8000-00000000000a', 'ativo'),
  ('00000000-0000-4000-8000-000000000002', 'Casa Antiga', '00000000-0000-4000-8000-00000000000a', 'inativo');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'proprietario'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000a', 'proprietario');

-- 1. Valores iniciais e regras das colunas
select lives_ok('set constraints all immediate', 'ambiente com o seu proprietário é aceito');
set constraints all deferred;
select results_eq(
  $$ select tipo, base_currency, timezone from public.workspaces where id = '00000000-0000-4000-8000-000000000001' $$,
  $$ values ('familiar', 'BRL', 'America/Sao_Paulo') $$, 'ambiente novo é familiar, em reais e no fuso de São Paulo'
);
select throws_ok(comando, codigo, null, caso)
from (values
  ('ambiente: nome em branco é recusado', '23514', $$ update public.workspaces set nome = ' ' $$),
  ('ambiente: tipo desconhecido é recusado', '23514', $$ update public.workspaces set tipo = 'empresa' $$),
  ('ambiente: moeda fora de BRL, USD e EUR é recusada', '23514', $$ update public.workspaces set base_currency = 'GBP' $$),
  ('ambiente: fuso inexistente é recusado', '22023', $$ update public.workspaces set timezone = 'America/Lugar_Nenhum' $$),
  ('ambiente: fuso que não é um nome é recusado', '23514', $$ update public.workspaces set timezone = 'ABC+3' $$),
  ('ambiente: status desconhecido é recusado', '23514', $$ update public.workspaces set status = 'suspenso' $$),
  ('ambiente não é apagado', 'P0001', $$ delete from public.workspaces $$),
  ('vínculo: papel desconhecido é recusado', '23514', $$ update public.workspace_members set role = 'visitante' $$),
  ('vínculo repetido no mesmo ambiente é recusado', '23505', $$ insert into public.workspace_members (workspace_id, user_id)
     values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a') $$)
) as t(caso, codigo, comando);

-- 2. `owner_id` e o vínculo de proprietário nunca discordam (a chave é conferida no fim da transação)
select throws_ok(comando || '; set constraints all immediate', codigo, null, caso)
from (values
  ('ambiente sem vínculo de proprietário é recusado', '23503', $$ insert into public.workspaces (nome, owner_id)
     values ('Sem dono', '00000000-0000-4000-8000-00000000000a') $$),
  ('owner_id não aponta para quem não é proprietário', '23503',
    $$ update public.workspaces set owner_id = '00000000-0000-4000-8000-00000000000b' $$),
  ('proprietário não é rebaixado sem transferir a posse', '23503', $$ update public.workspace_members set role = 'membro' $$),
  ('proprietário não é apagado', '23514', $$ update public.workspace_members set deleted_at = now() $$),
  ('proprietário não é inativado', '23514', $$ update public.workspace_members set status = 'inativo' $$),
  ('ambiente não tem dois proprietários', '23505', $$ insert into public.workspace_members (workspace_id, user_id, role)
     values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000b', 'proprietario') $$)
) as t(caso, codigo, comando);
select lives_ok(
  $$
    update public.workspace_members set role = 'admin' where workspace_id = '00000000-0000-4000-8000-000000000002';
    insert into public.workspace_members (workspace_id, user_id, role)
      values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000b', 'proprietario');
    update public.workspaces set owner_id = '00000000-0000-4000-8000-00000000000b'
      where id = '00000000-0000-4000-8000-000000000002';
    set constraints all immediate
  $$,
  'transferir a posse nas duas tabelas, na mesma transação, funciona'
);
set constraints all deferred;

-- 3. Token e regras do convite e da autorização de criação
select matches(private.gerar_token(), '^[0-9a-f]{64}$', 'token tem 32 bytes');
select isnt(private.gerar_token(), private.gerar_token(), 'cada token é diferente');
select is(
  private.hash_token('abc'), '\xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'::bytea,
  'hash do token é SHA-256'
);

-- Cria um convite com token conhecido, só para os testes.
create function pg_temp.convidar(
  token text, email text, papel text default 'membro',
  ambiente uuid default '00000000-0000-4000-8000-000000000001', criado timestamptz default now()
) returns void language sql as $$
  insert into private.workspace_invitations (workspace_id, email, role, token_hash, created_at, expires_at)
  values (ambiente, email, papel, private.hash_token(token), criado, criado + interval '168 hours');
$$;

select throws_ok(comando, codigo, null, caso)
from (values
  ('convite: e-mail com maiúscula é recusado', '23514', $$ select pg_temp.convidar('x', 'Bruno@exemplo.test') $$),
  ('convite: e-mail com espaço é recusado', '23514', $$ select pg_temp.convidar('x', ' bruno@exemplo.test') $$),
  ('convite: ninguém é convidado como proprietário', '23514', $$ select pg_temp.convidar('x', 'bruno@exemplo.test', 'proprietario') $$),
  ('convite: token em texto no lugar do hash é recusado', '23514', $$ insert into private.workspace_invitations
     (workspace_id, email, token_hash) values ('00000000-0000-4000-8000-000000000001', 'x@exemplo.test', 'token') $$),
  ('convite: validade acima de 7 dias é recusada', '23514', $$ insert into private.workspace_invitations
     (workspace_id, email, token_hash, expires_at)
     values ('00000000-0000-4000-8000-000000000001', 'x@exemplo.test', private.hash_token('x'), now() + interval '169 hours') $$),
  ('autorização: sem destinatário é recusada', '23514', $$ insert into private.workspace_creation_grants (token_hash)
     values (private.hash_token('x')) $$),
  ('autorização: e-mail e usuário juntos são recusados', '23514', $$ insert into private.workspace_creation_grants
     (email, user_id, token_hash) values ('ana@exemplo.test', '00000000-0000-4000-8000-00000000000a', private.hash_token('x')) $$),
  ('autorização: consumida e revogada ao mesmo tempo é recusada', '23514', $$ insert into private.workspace_creation_grants
     (email, token_hash, consumed_at, revoked_at) values ('x@exemplo.test', private.hash_token('x'), now(), now()) $$)
) as t(caso, codigo, comando);
select lives_ok(
  $$ insert into private.workspace_creation_grants (email, token_hash) values ('nova@exemplo.test', private.hash_token('g')) $$,
  'autorização de criação só por e-mail é aceita'
);

-- 4. T05: aceites negados. Cada caso cria o próprio convite; todos recebem o mesmo erro genérico.
create function pg_temp.aceitar(letra text, token text) returns uuid language sql volatile as $$
  select set_config('request.jwt.claims',
    case when letra = '' then '' else format('{"sub":"00000000-0000-4000-8000-00000000000%s"}', letra) end, true);
  select private.aceitar_convite(token);
$$;

select throws_ok(comando, 'P0001', 'convite_invalido', 'T05: ' || caso)
from (values
  ('e-mail divergente é negado', $$ select pg_temp.convidar('t', 'outra@exemplo.test'); select pg_temp.aceitar('b', 't') $$),
  ('token inexistente é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test'); select pg_temp.aceitar('b', 'outro') $$),
  ('token vazio é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test'); select pg_temp.aceitar('b', null) $$),
  ('convite vencido é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test', criado => now() - interval '169 hours');
     select pg_temp.aceitar('b', 't') $$),
  ('convite revogado é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test');
     update private.workspace_invitations set status = 'revogado'; select pg_temp.aceitar('b', 't') $$),
  ('ambiente inativo é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test', ambiente => '00000000-0000-4000-8000-000000000002');
     select pg_temp.aceitar('b', 't') $$),
  ('sem sessão é negado', $$ select pg_temp.convidar('t', 'bruno@exemplo.test'); select pg_temp.aceitar('', 't') $$),
  ('e-mail não confirmado é negado', $$ select pg_temp.convidar('t', 'caio@exemplo.test'); select pg_temp.aceitar('c', 't') $$),
  ('usuário inativo é negado', $$ select pg_temp.convidar('t', 'dora@exemplo.test'); select pg_temp.aceitar('d', 't') $$)
) as t(caso, comando);

-- Convite válido: funciona uma vez, com o papel do convite, e depois é negado.
select pg_temp.convidar('valido', 'bruno@exemplo.test', 'admin');
select throws_ok(
  $$ select pg_temp.convidar('segundo', 'bruno@exemplo.test') $$,
  '23505', null, 'só um convite pendente por e-mail em cada ambiente'
);
select is(
  pg_temp.aceitar('b', 'valido'), '00000000-0000-4000-8000-000000000001'::uuid,
  'convite válido é aceito e devolve o ambiente'
);
select throws_ok(
  $$ select pg_temp.aceitar('b', 'valido') $$, 'P0001', 'convite_invalido', 'T05: convite reutilizado é negado'
);
select results_eq(
  $$ select user_id, role, status from public.workspace_members
     where workspace_id = '00000000-0000-4000-8000-000000000001' and role <> 'proprietario' $$,
  $$ values ('00000000-0000-4000-8000-00000000000b'::uuid, 'admin', 'ativo') $$,
  'T05: depois de tudo, existe só o vínculo do convite válido'
);
select results_eq(
  $$ select status from private.workspace_invitations where workspace_id = '00000000-0000-4000-8000-000000000001' $$, array['aceito'], 'convite usado fica como aceito'
);

-- Convite novo não reativa nem muda o papel de quem já tem vínculo, e continua pendente.
update public.workspace_members set status = 'inativo'
where workspace_id = '00000000-0000-4000-8000-000000000001' and role = 'admin';
select pg_temp.convidar('de novo', 'bruno@exemplo.test');
select throws_ok(
  $$ select pg_temp.aceitar('b', 'de novo') $$, 'P0001', 'vinculo_ja_existe', 'quem já tem vínculo não aceita outro convite'
);
select results_eq(
  $$ select m.role, m.status, i.status from public.workspace_members m
     join private.workspace_invitations i using (workspace_id)
     where m.role = 'admin' and i.token_hash = private.hash_token('de novo') $$,
  $$ values ('admin', 'inativo', 'pendente') $$, 'a recusa não muda o vínculo nem gasta o convite'
);

-- 5. Nenhum papel da API tem acesso às tabelas nem às funções
create temp table tabelas (nome text);
insert into tabelas values ('public.workspaces'), ('public.workspace_members'),
  ('private.workspace_invitations'), ('private.workspace_creation_grants');

select is_empty(
  format(
    $$
      select papel, permissao
      from unnest(array['anon', 'authenticated', 'service_role']) as papel,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permissao
      where has_table_privilege(papel, %L, permissao)
    $$, nome),
  'nenhum papel da API tem permissão em ' || nome
) from tabelas;
select ok((select relrowsecurity from pg_class where oid = nome::regclass), nome || ' tem RLS ligado')
from tabelas;
select is_empty(
  $$
    select papel, p.oid::regprocedure
    from unnest(array['anon', 'authenticated', 'service_role']) as papel, pg_proc p
    where p.pronamespace = 'private'::regnamespace and has_function_privilege(papel, p.oid, 'execute')
  $$,
  'nenhum papel da API executa funções do schema private'
);

-- Na prática, com a sessão da Ana, que é proprietária (42501 = permissão negada)
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select throws_ok(comando, '42501', null, 'authenticated: ' || caso)
from (values
  ('não lê ambientes', 'select * from public.workspaces'),
  ('não lê vínculos', 'select * from public.workspace_members'),
  ('não muda o próprio papel', $$ update public.workspace_members set role = 'admin' $$),
  ('não lê convites', 'select * from private.workspace_invitations'),
  ('não lê autorizações', 'select * from private.workspace_creation_grants'),
  ('não chama o aceite direto', $$ select private.aceitar_convite('de novo') $$)
) as t(caso, comando);
reset role;

-- Segunda barreira: mesmo com permissão dada por engano, o RLS sem política nega
grant usage on schema private to authenticated;
grant select, insert, update on public.workspaces, public.workspace_members,
  private.workspace_invitations, private.workspace_creation_grants to authenticated;
grant select on tabelas to authenticated;
set local role authenticated;
select is_empty('select * from ' || nome, 'RLS: com permissão indevida, nada aparece em ' || nome) from tabelas;
select throws_ok(
  $$ insert into public.workspace_members (workspace_id, user_id)
     values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'RLS: com permissão indevida, ninguém cria o próprio vínculo'
);
reset role;

-- 6. `updated_at` é do servidor nas quatro tabelas
select is(
  (select count(*)::int from pg_trigger where tgname = 'set_updated_at' and tgrelid in (select nome::regclass from tabelas)),
  4, 'updated_at é atualizado pelo banco nas quatro tabelas'
);

select * from finish();

rollback;
