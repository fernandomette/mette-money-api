-- Etapa 02, card #3: ambientes, membros e convites (spec seções 3 e 7, decisões D01, D02 e D03).
--
-- `public.workspaces` e `public.workspace_members`: ambientes e quem participa de cada um.
-- `private.workspace_invitations`: convite para entrar em um ambiente que já existe.
-- `private.workspace_creation_grants`: autorização para criar um ambiente novo.
--
-- As duas últimas guardam hash de token, por isso ficam fora da API. O acesso às quatro começa
-- negado, como no card #2: nenhum papel tem permissão e o RLS fica ligado sem políticas (card #5).

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (btrim(nome) <> '' and char_length(nome) <= 120),
  tipo text not null default 'familiar' check (tipo in ('familiar')),
  owner_id uuid not null references public.profiles (auth_user_id) on delete restrict,
  -- Sempre 'proprietario'. Existe para a chave estrangeira `workspaces_owner_e_proprietario`.
  owner_role text not null generated always as ('proprietario') stored,
  base_currency text not null default 'BRL' check (base_currency in ('BRL', 'USD', 'EUR')),
  -- Só nomes como America/Sao_Paulo. O PostgreSQL recusa com erro 22023 o fuso que não conhece.
  timezone text not null default 'America/Sao_Paulo' check (
    timezone ~ '^[A-Za-z_]+(/[A-Za-z_-]+)+$'
    and (timestamptz '2000-01-01 00:00:00+00' at time zone timezone) is not null
  ),
  status text not null default 'ativo' check (status in ('ativo', 'inativo')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.workspaces is
  'Ambiente financeiro. É inativado, nunca apagado, para preservar o histórico.';

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  user_id uuid not null references public.profiles (auth_user_id) on delete restrict,
  role text not null default 'membro' check (role in ('membro', 'admin', 'proprietario')),
  status text not null default 'ativo' check (status in ('ativo', 'inativo')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  unique (workspace_id, user_id, role),
  constraint proprietario_sempre_ativo check (role <> 'proprietario' or status = 'ativo')
);

comment on table public.workspace_members is
  'Vínculo de um usuário com um ambiente. Remover alguém é inativar o vínculo.';

-- Lista "meus ambientes" depois do login.
create index workspace_members_user_id_idx on public.workspace_members (user_id);

-- Proprietário coerente: no máximo um por ambiente (índice), e ele é o `owner_id` (chave abaixo).
create unique index workspace_members_um_proprietario_idx
  on public.workspace_members (workspace_id) where role = 'proprietario';

-- Conferida só no fim da transação: criar o ambiente e transferir a posse mexem nas duas tabelas.
alter table public.workspaces add constraint workspaces_owner_e_proprietario
  foreign key (id, owner_id, owner_role)
  references public.workspace_members (workspace_id, user_id, role)
  deferrable initially deferred;

create table private.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete restrict,
  email text not null check (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+$'),
  -- Ninguém vira proprietário por convite: a posse só muda por transferência.
  role text not null default 'membro' check (role in ('membro', 'admin')),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  -- Em horas porque "7 days" muda de tamanho quando há horário de verão.
  expires_at timestamptz not null default now() + interval '168 hours',
  status text not null default 'pendente' check (status in ('pendente', 'aceito', 'revogado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint validade_de_ate_7_dias
    check (expires_at > created_at and expires_at <= created_at + interval '168 hours')
);

comment on table private.workspace_invitations is
  'Convite de uso único, preso ao e-mail. Vencido é o pendente com expires_at no passado.';

-- Um convite pendente por e-mail em cada ambiente: revogar um não deixa outro valendo.
create unique index workspace_invitations_um_pendente_idx
  on private.workspace_invitations (workspace_id, email) where status = 'pendente';

create table private.workspace_creation_grants (
  id uuid primary key default gen_random_uuid(),
  -- Destinatário: e-mail de quem ainda não tem cadastro ou usuário existente, nunca os dois.
  email text check (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+$'),
  user_id uuid references public.profiles (auth_user_id) on delete restrict,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null default now() + interval '168 hours',
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint um_destinatario check (num_nonnulls(email, user_id) = 1),
  constraint consumida_ou_revogada check (num_nonnulls(consumed_at, revoked_at) <= 1),
  constraint validade_de_ate_7_dias
    check (expires_at > created_at and expires_at <= created_at + interval '168 hours')
);

comment on table private.workspace_creation_grants is
  'Autorização de uso único para criar um ambiente (D03). O consumo entra no card #6.';

revoke all on
  public.workspaces, public.workspace_members,
  private.workspace_invitations, private.workspace_creation_grants
  from public, anon, authenticated, service_role;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table private.workspace_invitations enable row level security;
alter table private.workspace_creation_grants enable row level security;

create trigger set_updated_at before update on public.workspaces
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workspace_members
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on private.workspace_invitations
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on private.workspace_creation_grants
  for each row execute function private.set_updated_at();

create extension if not exists pgcrypto with schema extensions;

-- Token enviado à pessoa: 32 bytes aleatórios. O banco guarda só o hash, nunca este texto.
create function private.gerar_token() returns text
language sql volatile
set search_path = ''
as $$ select encode(extensions.gen_random_bytes(32), 'hex') $$;

-- SHA-256 simples basta porque o token é longo e aleatório; senha curta exigiria hash lento.
create function private.hash_token(p_token text) returns bytea
language sql stable
set search_path = ''
as $$ select sha256(convert_to(p_token, 'UTF8')) $$;

-- Aceita o convite em nome do usuário da sessão e devolve o ambiente. Tudo ou nada.
-- Quem é o usuário vem de `auth.uid()`, e o e-mail vem do cadastro: nenhum dos dois é parâmetro.
create function private.aceitar_convite(p_token text) returns uuid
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
    and i.status = 'pendente'
    and i.expires_at > now()
    and w.id = i.workspace_id and w.status = 'ativo'
    and p.auth_user_id = auth.uid() and p.status = 'ativo'
    and u.id = p.auth_user_id and u.email_confirmed_at is not null
    and lower(btrim(u.email)) = i.email
  returning i.workspace_id, i.role into v_workspace_id, v_role;

  -- Um erro só para todos os motivos: não revela se o token existe nem de quem é.
  if not found then
    raise exception 'convite_invalido';
  end if;

  -- Quem já tem vínculo não muda de papel nem é reativado por convite. O erro desfaz o consumo.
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
  private.gerar_token(), private.hash_token(text), private.aceitar_convite(text)
  from public, anon, authenticated, service_role;
