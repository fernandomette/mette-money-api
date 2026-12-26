-- Etapa 02, card #2: identidade dos usuários (spec seções 3 e 7, decisão D29).
--
-- `public.profiles`: nome e status global de cada usuário.
-- `private.user_privileges`: `is_admin`, separado do perfil e fora da API.
--
-- Acesso negado por padrão, em duas barreiras: nenhum papel da API recebe permissão, e o RLS fica
-- ligado sem nenhuma política. A leitura será liberada quando houver verificação de dispositivo.

-- Schema fora da API (não está em `api.schemas` do config.jsonc).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

create table public.profiles (
  auth_user_id uuid primary key references auth.users (id) on delete restrict,
  nome text not null check (btrim(nome) <> '' and char_length(nome) <= 120),
  status text not null default 'ativo' check (status in ('ativo', 'inativo')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'Perfil e status global. Usuário é inativado, nunca apagado, para preservar o histórico.';

create table private.user_privileges (
  auth_user_id uuid primary key references public.profiles (auth_user_id) on delete restrict,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table private.user_privileges is
  'Master global. Só muda por acesso administrativo ao banco. Usuário sem registro não é admin.';

-- O Supabase dá todas as permissões aos papéis da API em cada tabela nova do schema public.
-- `service_role` entra na lista porque ignora o RLS: cada card libera só o que o backend precisar.
revoke all on public.profiles, private.user_privileges
  from public, anon, authenticated, service_role;

alter table public.profiles enable row level security;
alter table private.user_privileges enable row level security;

create function private.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated, service_role;

create trigger set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

create trigger set_updated_at before update on private.user_privileges
  for each row execute function private.set_updated_at();
