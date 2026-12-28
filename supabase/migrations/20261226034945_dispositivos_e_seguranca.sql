-- Etapa 02, card #4: dispositivos, desafios e eventos de segurança (spec seções 3 e 7, decisão D23).
--
-- `private.user_devices`: navegadores (ou instalações) que cada usuário aprovou.
-- `private.device_sessions`: qual sessão de login está liberada, em qual dispositivo e até quando.
-- `private.security_challenges`: código enviado por e-mail para aprovar um navegador novo.
-- `private.security_events`: histórico de segurança, que só aceita inclusão.
--
-- As quatro ficam fora da API: guardam hash ou dizem quem está liberado. O acesso começa negado,
-- como nos cards #2 e #3. Envio e validação do código são o card #8; a conferência da sessão, o #9.

create table private.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (auth_user_id) on delete restrict,
  nome text not null check (btrim(nome) <> '' and char_length(nome) <= 120),
  tipo text not null check (tipo in ('celular', 'tablet', 'computador', 'outro')),
  -- Só para a pessoa reconhecer o aparelho na lista; nunca serve para autorizar.
  browser text check (btrim(browser) <> '' and char_length(browser) <= 120),
  -- `private.hash_token` da credencial criada por `private.gerar_token`, que só o navegador guarda.
  credential_hash bytea not null unique check (octet_length(credential_hash) = 32),
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Alvo da chave estrangeira `sessao_do_dono_do_dispositivo`.
  unique (id, user_id)
);

comment on table private.user_devices is
  'Navegador ou instalação. Só vale com verified_at preenchido e revoked_at vazio.';

-- Lista "meus dispositivos".
create index user_devices_user_id_idx on private.user_devices (user_id);

create table private.device_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id uuid not null,
  -- O mesmo valor do campo `session_id` do token de login. Sair da conta apaga a sessão no
  -- Supabase e, junto, esta linha: o token que sobrar perde a aprovação na hora.
  session_id uuid not null references auth.sessions (id) on delete cascade,
  -- 30 dias, em horas porque "30 days" muda de tamanho quando há horário de verão.
  expires_at timestamptz not null default now() + interval '720 hours',
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Leva o usuário junto: não há como liberar uma sessão usando o dispositivo de outra pessoa.
  constraint sessao_do_dono_do_dispositivo foreign key (device_id, user_id)
    references private.user_devices (id, user_id) on delete restrict,
  constraint validade_de_ate_30_dias
    check (expires_at > created_at and expires_at <= created_at + interval '720 hours')
);

comment on table private.device_sessions is
  'Sessão de login liberada em um dispositivo. Revogar o dispositivo também a invalida.';

-- Uma liberação não revogada por sessão: revogar uma não deixa outra valendo.
create unique index device_sessions_uma_por_sessao_idx
  on private.device_sessions (session_id) where revoked_at is null;

-- Revogar as sessões de um usuário ou de um dispositivo dele.
create index device_sessions_user_id_device_id_idx on private.device_sessions (user_id, device_id);

create table private.security_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (auth_user_id) on delete restrict,
  finalidade text not null check (finalidade in ('novo_dispositivo')),
  -- 32 bytes, o que recusa o código em texto. SHA-256 simples não serve aqui: o código é curto e
  -- seria descoberto testando todos. O card #8 deve usar HMAC-SHA-256, com chave fora do banco.
  code_hash bytea not null check (octet_length(code_hash) = 32),
  -- Sem valor padrão: validade e limite de tentativas são decisões do card #8.
  expires_at timestamptz not null,
  tentativas integer not null default 0 check (tentativas >= 0),
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint validade_no_futuro check (expires_at > created_at)
);

comment on table private.security_challenges is
  'Código de uso único enviado por e-mail. Usado é o que tem consumed_at preenchido.';

create index security_challenges_user_id_idx on private.security_challenges (user_id);

create table private.security_events (
  id uuid primary key default gen_random_uuid(),
  -- Vazio quando não se sabe quem é, como numa tentativa sem usuário identificado.
  actor_id uuid references public.profiles (auth_user_id) on delete restrict,
  -- Lista fechada, sem campo de texto livre: não há onde escrever código, token ou senha.
  -- Cada card acrescenta aqui os eventos que passar a registrar.
  tipo text not null constraint tipo_conhecido check (tipo in (
    'codigo_enviado', 'codigo_validado', 'dispositivo_aprovado', 'dispositivo_revogado', 'sessao_revogada'
  )),
  -- Id do desafio, dispositivo ou sessão; o `tipo` diz qual. Sem chave estrangeira, porque o
  -- histórico continua depois que o alvo é apagado.
  target_id uuid,
  resultado text not null check (resultado in ('sucesso', 'falha')),
  created_at timestamptz not null default now()
);

comment on table private.security_events is
  'Histórico de segurança, sem segredos. Só aceita inclusão: não se altera nem se apaga.';

create index security_events_actor_id_created_at_idx
  on private.security_events (actor_id, created_at desc);

revoke all on
  private.user_devices, private.device_sessions,
  private.security_challenges, private.security_events
  from public, anon, authenticated, service_role;

alter table private.user_devices enable row level security;
alter table private.device_sessions enable row level security;
alter table private.security_challenges enable row level security;
alter table private.security_events enable row level security;

create trigger set_updated_at before update on private.user_devices
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on private.device_sessions
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on private.security_challenges
  for each row execute function private.set_updated_at();

-- Vale até para o dono da tabela e para funções privilegiadas, que passam por permissões e RLS.
create function private.recusar_alteracao() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'historico_somente_inclusao';
end;
$$;

revoke all on function private.recusar_alteracao() from public, anon, authenticated, service_role;

create trigger somente_inclusao before update or delete or truncate on private.security_events
  for each statement execute function private.recusar_alteracao();
