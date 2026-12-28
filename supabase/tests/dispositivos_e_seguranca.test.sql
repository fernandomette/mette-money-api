-- Card #4: dispositivos, sessões liberadas, desafios e eventos de segurança.
-- Prepara o T03 (sessão sem dispositivo aprovado) e o T29 (código vencido ou repetido), que serão
-- provados nos cards #9 e #8. Aqui: acesso negado, restrições das tabelas e histórico imutável.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(44);

-- Usuários e sessões fictícios. O rollback do fim apaga tudo.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test'),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, nome) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício');
insert into auth.sessions (id, user_id) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000000a');

-- Dispositivo da Ana, com uma sessão liberada, um desafio e um evento.
insert into private.user_devices (id, user_id, nome, tipo, browser, credential_hash) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a',
   'Celular Fictício', 'celular', 'Navegador Fictício', private.hash_token('credencial'));
insert into private.device_sessions (user_id, device_id, session_id) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1');
insert into private.security_challenges (user_id, finalidade, code_hash, expires_at) values
  ('00000000-0000-4000-8000-00000000000a', 'novo_dispositivo', sha256('codigo'), now() + interval '1 minute');
insert into private.security_events (actor_id, tipo, target_id, resultado) values
  ('00000000-0000-4000-8000-00000000000a', 'dispositivo_aprovado', '00000000-0000-4000-8000-0000000000d1', 'sucesso');

-- 1. Valores iniciais: nada nasce aprovado
select results_eq(
  $$ select verified_at, revoked_at from private.user_devices where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  $$ values (null::timestamptz, null::timestamptz) $$, 'dispositivo novo não nasce aprovado'
);
select results_eq(
  $$ select expires_at = now() + interval '720 hours' from private.device_sessions where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array[true], 'sessão liberada vale 30 dias por padrão'
);
select results_eq(
  $$ select tentativas, consumed_at from private.security_challenges where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  $$ values (0, null::timestamptz) $$, 'desafio começa sem tentativas e sem uso'
);
select col_hasnt_default('private', 'security_challenges', 'expires_at', 'validade do código é sempre informada');

-- 2. Regras das colunas
select throws_ok(comando, codigo, null, caso)
from (values
  ('dispositivo: nome em branco é recusado', '23514', $$ update private.user_devices set nome = ' ' $$),
  ('dispositivo: tipo desconhecido é recusado', '23514', $$ update private.user_devices set tipo = 'geladeira' $$),
  ('dispositivo: credencial em texto no lugar do hash é recusada', '23514',
    $$ update private.user_devices set credential_hash = convert_to(private.gerar_token(), 'UTF8') $$),
  ('dispositivo: credencial repetida é recusada', '23505', $$ insert into private.user_devices (user_id, nome, tipo, credential_hash)
     values ('00000000-0000-4000-8000-00000000000b', 'Outro', 'outro', private.hash_token('credencial')) $$),
  ('dispositivo não é apagado', 'P0001', $$ delete from private.user_devices $$),
  ('sessão: login inexistente é recusado', '23503', $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', gen_random_uuid()) $$),
  ('sessão: validade acima de 30 dias é recusada', '23514',
    $$ update private.device_sessions set expires_at = created_at + interval '721 hours' $$),
  ('sessão: validade no passado é recusada', '23514', $$ update private.device_sessions set expires_at = created_at $$),
  ('sessão: duas liberações ao mesmo tempo são recusadas', '23505', $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1') $$),
  ('desafio: finalidade desconhecida é recusada', '23514', $$ update private.security_challenges set finalidade = 'outra' $$),
  ('desafio: código em texto no lugar do hash é recusado', '23514', $$ update private.security_challenges set code_hash = '000000' $$),
  ('desafio: tentativas negativas são recusadas', '23514', $$ update private.security_challenges set tentativas = -1 $$),
  ('desafio: validade no passado é recusada', '23514', $$ update private.security_challenges set expires_at = created_at $$),
  ('evento: tipo fora da lista é recusado', '23514', $$ insert into private.security_events (tipo, resultado) values ('000000', 'sucesso') $$),
  ('evento: resultado fora da lista é recusado', '23514',
    $$ insert into private.security_events (tipo, resultado) values ('codigo_validado', '000000') $$)
) as t(caso, codigo, comando);

-- 3. A sessão pertence ao dono do dispositivo, garantido pelo banco
select throws_ok(comando, '23503', null, caso)
from (values
  ('Bruno não libera sessão com o dispositivo da Ana', $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2') $$),
  ('sessão liberada não passa para outro usuário', $$ update private.device_sessions set user_id = '00000000-0000-4000-8000-00000000000b' $$),
  ('dispositivo com sessão não troca de dono', $$ update private.user_devices set user_id = '00000000-0000-4000-8000-00000000000b' $$)
) as t(caso, comando);

-- 4. Revogar permite liberar de novo, e sair da conta encerra a liberação sem apagar a linha
update private.device_sessions set revoked_at = now() where user_id = '00000000-0000-4000-8000-00000000000a';
select lives_ok(
  $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1') $$,
  'depois de revogada, a mesma sessão pode ser liberada de novo'
);
delete from auth.sessions where id = '00000000-0000-4000-8000-0000000000a1';
select results_eq(
  $$ select revoked_at is not null from private.device_sessions where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  array[true, true], 'sair da conta encerra a liberação e preserva as linhas'
);

-- 5. Histórico: nem o administrador do banco altera ou apaga por engano
select throws_ok(comando, 'P0001', 'historico_somente_inclusao', 'evento não é ' || caso)
from (values
  ('alterado', $$ update private.security_events set resultado = 'falha' $$),
  ('apagado', 'delete from private.security_events'),
  ('apagado com truncate', 'truncate private.security_events')
) as t(caso, comando);
select results_eq(
  $$ select tipo, resultado from private.security_events where actor_id = '00000000-0000-4000-8000-00000000000a' $$,
  $$ values ('dispositivo_aprovado', 'sucesso') $$, 'o evento continua igual depois das tentativas'
);
-- Coluna de texto nova precisa de lista fechada: esta conferência obriga a pensar nisso.
select results_eq(
  $$ select column_name::text collate "default" from information_schema.columns
     where table_schema = 'private' and table_name = 'security_events'
       and data_type not in ('uuid', 'timestamp with time zone') order by 1 $$,
  array['resultado', 'tipo'], 'evento só tem texto em colunas de lista fechada'
);

-- 6. Nenhum papel da API tem acesso, nem o do backend (service_role), que ignora RLS
create temp table tabelas (nome text);
insert into tabelas values ('private.user_devices'), ('private.device_sessions'),
  ('private.security_challenges'), ('private.security_events');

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
    select papel from unnest(array['anon', 'authenticated', 'service_role']) as papel
    where has_function_privilege(papel, 'private.recusar_alteracao()', 'execute')
  $$,
  'nenhum papel da API executa a função do histórico'
);

-- Segunda barreira: mesmo com permissão dada por engano, o RLS sem política nega
grant usage on schema private to authenticated;
grant select, insert on private.user_devices, private.device_sessions,
  private.security_challenges, private.security_events to authenticated;
grant select on tabelas to authenticated;
insert into private.device_sessions (user_id, device_id, session_id) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2');
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select is_empty('select * from ' || nome, 'RLS: com permissão indevida, nada aparece em ' || nome) from tabelas;
select throws_ok(
  $$ insert into private.device_sessions (user_id, device_id, session_id) values
     ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2') $$,
  '42501', null, 'RLS: com permissão indevida, ninguém libera a própria sessão'
);
reset role;

-- 7. `updated_at` é do servidor nas três tabelas que mudam
select is(
  (select count(*)::int from pg_trigger where tgname = 'set_updated_at' and tgrelid in (select nome::regclass from tabelas)),
  3, 'updated_at é atualizado pelo banco nas três tabelas que mudam'
);

select * from finish();

rollback;
