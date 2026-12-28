-- Etapa 02, card #74: autoria, auditoria e bloqueio de exclusão (decisão D35, spec seções 4 e 7).
--
-- Toda tabela do projeto tem quatro gatilhos: `set_updated_at` (cards #2 a #4) e os três daqui.
--
-- * `registrar_autoria`: preenche quem criou, alterou e apagou.
-- * `auditar`: grava a mudança em `private.audit_logs`.
-- * `sem_exclusao`: recusa DELETE e TRUNCATE.
--
-- `audit_logs` e `security_events` são a exceção: têm só `somente_inclusao`. O teste
-- supabase/tests/exclusao_e_auditoria.test.sql falha se uma tabela nova vier sem os gatilhos.
--
-- O autor é `auth.uid()`: o usuário que o backend informou na transação, tirado do login conferido.
-- Sem usuário (seed, tarefa administrativa, serviço de login), o autor fica vazio, e `db_role`, em
-- `audit_logs`, diz por qual usuário do banco a mudança entrou.
--
-- As funções que leem `auth` ou gravam em `private` são `security definer`, porque o `app_backend`
-- não alcança esses schemas. Nenhuma recebe parâmetro de quem chama, e ninguém pode chamá-las direto.

-- ---------------------------------------------------------------------------
-- Autoria
-- ---------------------------------------------------------------------------

-- Sobrescreve o que veio no comando: autor enviado pelo cliente não tem efeito.
create function private.registrar_autoria() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_autor uuid := auth.uid();
begin
  new.updated_by := v_autor;

  if tg_op = 'INSERT' then
    new.created_by := v_autor;
    new.deleted_by := case when new.deleted_at is not null then v_autor end;
    return new;
  end if;

  -- A criação não se reescreve.
  new.created_at := old.created_at;
  new.created_by := old.created_by;

  if new.deleted_at is null then
    new.deleted_by := null;
  elsif old.deleted_at is null then
    new.deleted_at := now();
    new.deleted_by := v_autor;
  else
    -- Já estava apagada: vale a primeira exclusão.
    new.deleted_at := old.deleted_at;
    new.deleted_by := old.deleted_by;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Auditoria
-- ---------------------------------------------------------------------------

-- Parâmetros do gatilho: as colunas da chave primária e as colunas cujo valor pode ser gravado.
--
-- A lista é do que pode, não do que é proibido: coluna nova fica de fora até alguém incluí-la. Ficam
-- de fora os hashes e os dados pessoais (nome da pessoa, e-mail, nome do aparelho e navegador), porque
-- o que entra em `audit_logs` não sai mais. Se uma coluna fora da lista mudar, só o nome dela
-- aparece, em `campos`.
create function private.auditar() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chave text[] := string_to_array(tg_argv[0], ',');
  v_permitidas text[] := string_to_array(tg_argv[1], ',');
  v_depois jsonb := to_jsonb(new);
  v_antes jsonb;
  v_campos text[];
  v_acao text := 'criar';
begin
  if tg_op = 'UPDATE' then
    v_antes := to_jsonb(old);
    v_acao := case
      when old.deleted_at is null and new.deleted_at is not null then 'apagar'
      when old.deleted_at is not null and new.deleted_at is null then 'restaurar'
      else 'alterar'
    end;
    select coalesce(array_agg(key order by key), '{}') into v_campos
    from jsonb_each(v_depois)
    where value is distinct from v_antes -> key and key not in ('updated_at', 'updated_by');
  end if;

  insert into private.audit_logs
    (actor_id, db_role, entidade, entidade_id, acao, campos, antes, depois, request_id)
  values (
    auth.uid(),
    session_user,
    tg_table_name,
    (select string_agg(v_depois ->> coluna, '/' order by ordem)
       from unnest(v_chave) with ordinality as c (coluna, ordem)),
    v_acao,
    v_campos,
    case when tg_op = 'UPDATE' then
      (select jsonb_object_agg(coluna, v_antes -> coluna) from unnest(v_permitidas) as coluna)
    end,
    (select jsonb_object_agg(coluna, v_depois -> coluna) from unnest(v_permitidas) as coluna),
    nullif(current_setting('app.request_id', true), '')::uuid
  );
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Bloqueio de exclusão
-- ---------------------------------------------------------------------------

-- Vale até para o dono da tabela e para exclusão em cascata, que passam por permissões e RLS.
create function private.recusar_exclusao() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'exclusao_proibida'
    using hint = 'Nada é apagado de verdade (D35): preencha deleted_at.';
end;
$$;

create trigger registrar_autoria before insert or update on public.profiles
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on public.profiles
  for each row execute function private.auditar('auth_user_id', 'status');
create trigger sem_exclusao before delete or truncate on public.profiles
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.user_privileges
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.user_privileges
  for each row execute function private.auditar('auth_user_id', 'is_admin');
create trigger sem_exclusao before delete or truncate on private.user_privileges
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on public.workspaces
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on public.workspaces
  for each row execute function private.auditar('id', 'nome,tipo,owner_id,base_currency,timezone,status');
create trigger sem_exclusao before delete or truncate on public.workspaces
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on public.workspace_members
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on public.workspace_members
  for each row execute function private.auditar('workspace_id,user_id', 'workspace_id,user_id,role,status');
create trigger sem_exclusao before delete or truncate on public.workspace_members
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.workspace_invitations
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.workspace_invitations
  for each row execute function private.auditar('id', 'workspace_id,role,expires_at,status');
create trigger sem_exclusao before delete or truncate on private.workspace_invitations
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.workspace_creation_grants
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.workspace_creation_grants
  for each row execute function private.auditar('id', 'user_id,expires_at,consumed_at,revoked_at');
create trigger sem_exclusao before delete or truncate on private.workspace_creation_grants
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.user_devices
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.user_devices
  for each row execute function private.auditar('id', 'user_id,tipo,verified_at,revoked_at');
create trigger sem_exclusao before delete or truncate on private.user_devices
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.device_sessions
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.device_sessions
  for each row execute function private.auditar('id', 'user_id,device_id,expires_at,revoked_at');
create trigger sem_exclusao before delete or truncate on private.device_sessions
  for each statement execute function private.recusar_exclusao();

create trigger registrar_autoria before insert or update on private.security_challenges
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on private.security_challenges
  for each row execute function private.auditar('id', 'user_id,finalidade,expires_at,tentativas,consumed_at');
create trigger sem_exclusao before delete or truncate on private.security_challenges
  for each statement execute function private.recusar_exclusao();

-- `security_events` já tem este gatilho desde o card #4.
create trigger somente_inclusao before update or delete or truncate on private.audit_logs
  for each statement execute function private.recusar_alteracao();

comment on table private.audit_logs is
  'Quem mudou o quê, sem segredos nem dados pessoais. Só aceita inclusão, feita pelo gatilho auditar.';

revoke all on private.audit_logs from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sair da conta encerra a sessão do dispositivo
-- ---------------------------------------------------------------------------

-- O token de login vale até 1 hora depois da saída. Antes, a linha sumia e ele perdia a aprovação;
-- agora ela fica, então `revoked_at` precisa ser preenchido na mesma transação em que o Supabase Auth
-- apaga a sessão. Se este gatilho falhar, a saída também falha: nunca sobra uma linha aberta.
create function private.encerrar_sessao_do_dispositivo() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.device_sessions set revoked_at = now()
  where session_id = old.id and revoked_at is null;
  return null;
end;
$$;

create trigger encerrar_sessao_do_dispositivo after delete on auth.sessions
  for each row execute function private.encerrar_sessao_do_dispositivo();

-- Faz o papel da chave estrangeira que saiu e confere também o dono do login.
create function private.conferir_sessao() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.revoked_at is not null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.revoked_at is not null then
      raise exception 'sessao_encerrada' using hint = 'Sessão encerrada não reabre: crie outra linha.';
    end if;
    -- Sem troca de login ou de dono não há o que conferir. Travar o login aqui poderia prender
    -- (deadlock) quem estivesse saindo da conta ao mesmo tempo.
    if new.session_id = old.session_id and new.user_id = old.user_id then
      return new;
    end if;
  end if;

  -- A trava faz a saída da conta esperar esta transação e então encerrar a linha recém-criada.
  perform from auth.sessions where id = new.session_id and user_id = new.user_id for key share;
  if not found then
    raise exception 'sessao_inexistente' using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;

create trigger conferir_sessao before insert or update on private.device_sessions
  for each row execute function private.conferir_sessao();

comment on table private.device_sessions is
  'Sessão de login liberada em um dispositivo. Sair da conta encerra a linha (revoked_at). Revogar o dispositivo também a invalida.';

-- ---------------------------------------------------------------------------
-- Convite apagado não vale
-- ---------------------------------------------------------------------------

-- Igual à do card #3, com as três conferências de `deleted_at`. O card #6 a substitui pelo backend.
create or replace function private.aceitar_convite(p_token text) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_role text;
begin
  -- Conferir e consumir no mesmo comando. Em dois aceites simultâneos, o segundo espera o
  -- primeiro terminar, vê que o convite não está mais pendente e não encontra nada.
  update private.workspace_invitations i
  set status = 'aceito'
  from public.workspaces w, public.profiles p, auth.users u
  where i.token_hash = private.hash_token(p_token)
    and i.status = 'pendente' and i.deleted_at is null
    and i.expires_at > now()
    and w.id = i.workspace_id and w.status = 'ativo' and w.deleted_at is null
    and p.auth_user_id = auth.uid() and p.status = 'ativo' and p.deleted_at is null
    and u.id = p.auth_user_id and u.email_confirmed_at is not null
    and lower(btrim(u.email)) = i.email
  returning i.workspace_id, i.role into v_workspace_id, v_role;

  -- Um erro só para todos os motivos: não revela se o token existe nem de quem é.
  if not found then
    raise exception 'convite_invalido';
  end if;

  -- Quem já tem vínculo, mesmo inativo ou apagado, não muda de papel nem volta por convite. O erro
  -- desfaz o consumo.
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, auth.uid(), v_role)
  on conflict (workspace_id, user_id) do nothing;
  if not found then
    raise exception 'vinculo_ja_existe';
  end if;

  return v_workspace_id;
end;
$$;

revoke all on function
  private.registrar_autoria(), private.auditar(), private.recusar_exclusao(),
  private.encerrar_sessao_do_dispositivo(), private.conferir_sessao()
  from public, anon, authenticated, service_role;
