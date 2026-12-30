-- Card #4: dispositivos, sessões liberadas, desafios e eventos de segurança.
-- Prepara o T03 (sessão sem dispositivo aprovado) e o T29 (código vencido ou repetido), que serão
-- provados nos cards #9 e #8. Aqui: acesso negado e restrições das tabelas. Que o backend só inclui no
-- histórico está em app_backend.test.sql.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

-- Usuários e sessões fictícios. O rollback do fim apaga tudo.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'ana@exemplo.test'),
  ('00000000-0000-4000-8000-00000000000b', 'bruno@exemplo.test');
insert into public.profiles (auth_user_id, name) values
  ('00000000-0000-4000-8000-00000000000a', 'Ana Fictícia'),
  ('00000000-0000-4000-8000-00000000000b', 'Bruno Fictício');
insert into auth.sessions (id, user_id) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000000a');

-- Dispositivo da Ana, com uma sessão liberada, um desafio e um evento.
insert into private.user_devices (id, user_id, name, type, browser, credential_hash) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a',
   'Celular Fictício', 'phone', 'Navegador Fictício', sha256('credential'));
insert into private.device_sessions (user_id, device_id, session_id) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1');
insert into private.security_challenges (user_id, purpose, code_hash, expires_at) values
  ('00000000-0000-4000-8000-00000000000a', 'new_device', sha256('code'), now() + interval '1 minute');
insert into private.security_events (actor_id, type, target_id, result) values
  ('00000000-0000-4000-8000-00000000000a', 'device_approved', '00000000-0000-4000-8000-0000000000d1', 'success');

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
  $$ select attempts, consumed_at from private.security_challenges where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  $$ values (0, null::timestamptz) $$, 'desafio começa sem tentativas e sem uso'
);
select col_hasnt_default('private', 'security_challenges', 'expires_at', 'validade do código é sempre informada');

-- 2. Regras das colunas
select throws_ok(command, code, null, test_case)
from (values
  ('dispositivo: nome em branco é recusado', '23514', $$ update private.user_devices set name = ' ' $$),
  ('dispositivo: tipo desconhecido é recusado', '23514', $$ update private.user_devices set type = 'fridge' $$),
  ('dispositivo: credencial em texto no lugar do hash é recusada', '23514',
    $$ update private.user_devices set credential_hash = convert_to(repeat('a', 64), 'UTF8') $$),
  ('dispositivo: credencial repetida é recusada', '23505', $$ insert into private.user_devices (user_id, name, type, credential_hash)
     values ('00000000-0000-4000-8000-00000000000b', 'Outro', 'other', sha256('credential')) $$),
  ('sessão: validade acima de 30 dias é recusada', '23514',
    $$ update private.device_sessions set expires_at = created_at + interval '721 hours' $$),
  ('sessão: validade no passado é recusada', '23514', $$ update private.device_sessions set expires_at = created_at $$),
  ('sessão: duas liberações ao mesmo tempo são recusadas', '23505', $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1') $$),
  ('desafio: finalidade desconhecida é recusada', '23514', $$ update private.security_challenges set purpose = 'other_purpose' $$),
  ('desafio: código em texto no lugar do hash é recusado', '23514', $$ update private.security_challenges set code_hash = '000000' $$),
  ('desafio: tentativas negativas são recusadas', '23514', $$ update private.security_challenges set attempts = -1 $$),
  ('desafio: validade no passado é recusada', '23514', $$ update private.security_challenges set expires_at = created_at $$),
  ('evento: tipo fora da lista é recusado', '23514', $$ insert into private.security_events (type, result) values ('000000', 'success') $$),
  ('evento: resultado fora da lista é recusado', '23514',
    $$ insert into private.security_events (type, result) values ('code_verified', '000000') $$)
) as t(test_case, code, command);

-- 3. A sessão pertence ao dono do dispositivo, garantido pelo banco
select throws_ok(command, '23503', null, test_case)
from (values
  ('Bruno não libera sessão com o dispositivo da Ana', $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2') $$),
  ('sessão liberada não passa para outro usuário', $$ update private.device_sessions set user_id = '00000000-0000-4000-8000-00000000000b' $$),
  ('dispositivo com sessão não troca de dono', $$ update private.user_devices set user_id = '00000000-0000-4000-8000-00000000000b' $$)
) as t(test_case, command);

-- 4. Revogar permite liberar de novo, e nada é apagado antes de encerrar
update private.device_sessions set revoked_at = now() where user_id = '00000000-0000-4000-8000-00000000000a';
select lives_ok(
  $$ insert into private.device_sessions (user_id, device_id, session_id)
     values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1') $$,
  'depois de revogada, a mesma sessão pode ser liberada de novo'
);
select throws_ok(command, '23514', null, test_case)
from (values
  ('sessão aberta não é apagada sem encerrar', $$ update private.device_sessions set deleted_at = now() where revoked_at is null $$),
  ('dispositivo não é apagado sem revogar', $$ update private.user_devices set deleted_at = now() where revoked_at is null $$)
) as t(test_case, command);

-- 5. Coluna de texto nova precisa de lista fechada: esta conferência obriga a pensar nisso.
select results_eq(
  $$ select column_name::text collate "default" from information_schema.columns
     where table_schema = 'private' and table_name = 'security_events'
       and data_type not in ('uuid', 'timestamp with time zone') order by 1 $$,
  array['result', 'type'], 'evento só tem texto em colunas de lista fechada'
);

-- 6. Nenhum papel da API tem acesso, nem o do backend (service_role)
create temp table tables (name text);
insert into tables values ('private.user_devices'), ('private.device_sessions'),
  ('private.security_challenges'), ('private.security_events');

select is_empty(
  format(
    $$
      select role_name, permission
      from unnest(array['anon', 'authenticated', 'service_role']) as role_name,
           unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as permission
      where has_table_privilege(role_name, %L, permission)
    $$, name),
  'nenhum papel da API tem permissão em ' || name
) from tables;
select * from finish();

rollback;
