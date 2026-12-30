-- Permissões do banco (decisões D33 e D38), escritas à mão porque o Drizzle Kit não as gera.
--
-- Nenhum papel da API do Supabase alcança as tabelas: o caminho é um só, pelo backend, que conecta como
-- `app_backend` e recebe aqui apenas o que o código de hoje usa. Ele não tem `DELETE` em nada.

-- ---------------------------------------------------------------------------
-- Papel do backend
-- ---------------------------------------------------------------------------

-- Nasce sem poder entrar. `npm run db:backend` sorteia a senha local e libera a entrada: segredo não vai
-- para o repositório. O papel é do servidor inteiro, por isso pode já existir ao recriar o banco.
do $$
begin
  if not exists (select from pg_roles where rolname = 'app_backend') then
    create role app_backend nologin;
  end if;
end;
$$;
alter role app_backend noinherit nobypassrls nocreatedb nocreaterole noreplication;

-- ---------------------------------------------------------------------------
-- Acesso negado por padrão
-- ---------------------------------------------------------------------------

-- O Supabase dá todas as permissões aos papéis da API em cada tabela nova do schema public.
-- `service_role` entra na lista porque cada card libera só o que o backend precisar.
revoke all on schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema public, private from public, anon, authenticated, service_role;

-- O mesmo para o que for criado depois.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;
-- O PostgreSQL deixa qualquer um executar função nova. Esta regra vale para todos os schemas.
alter default privileges for role postgres revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- O que o backend pode
-- ---------------------------------------------------------------------------

grant usage on schema public, private to app_backend;

-- `updated_at` e `updated_by` o repositório preenche em toda gravação. `created_at`, `created_by`, chave
-- primária e ambiente da linha não entram em nenhuma lista: depois de criadas, não mudam.
grant select, insert, update (name, updated_at, updated_by) on public.profiles to app_backend;
grant select, insert on public.companies to app_backend;
grant select, insert, update (status, deleted_at, deleted_by, updated_at, updated_by)
  on public.company_members to app_backend;
grant select, insert, update (status, deactivated_by, updated_at, updated_by)
  on public.workspaces to app_backend;
grant select, insert, update (status, deleted_at, deleted_by, updated_at, updated_by)
  on public.workspace_members to app_backend;

-- Enviar, cancelar e aceitar convite. O hash do token pode ser procurado, mas não alterado.
grant select, insert, update (status, updated_at, updated_by) on private.company_invitations to app_backend;
grant select, insert, update (status, updated_at, updated_by)
  on private.company_creation_grants to app_backend;

-- Saber quem é Super Admin Master. Não há permissão para mudar.
grant select (auth_user_id, is_master, deleted_at) on private.user_privileges to app_backend;

-- Conferir a sessão aprovada e encerrá-la ao sair. O hash da credencial do aparelho não é lido.
grant select (id, user_id, verified_at, revoked_at, deleted_at) on private.user_devices to app_backend;
grant select, update (revoked_at, updated_at, updated_by) on private.device_sessions to app_backend;

-- Só incluir: nem ler, nem alterar, nem apagar.
grant insert on private.audit_logs to app_backend;

-- ---------------------------------------------------------------------------
-- Descrição das tabelas
-- ---------------------------------------------------------------------------

comment on table public.profiles is
  'Perfil e status global. Usuário é inativado, nunca apagado, para preservar o histórico.';
comment on table private.user_privileges is
  'Master global. Só muda por acesso administrativo ao banco. Usuário sem registro não é Master.';
comment on table public.companies is
  'Companhia: agrupa ambientes e pessoas. Uma nunca enxerga outra. É inativada, nunca apagada de verdade.';
comment on table public.company_members is
  'Vínculo de uma pessoa com uma companhia, com o papel dela. Pode não sobrar nenhum administrador.';
comment on table public.workspaces is
  'Ambiente financeiro. É inativado, nunca apagado, para preservar o histórico.';
comment on table public.workspace_members is
  'Ambientes liberados para cada membro da companhia. Administrador não precisa de linha aqui.';
comment on table private.company_invitations is
  'Convite de uso único para entrar na companhia, preso ao e-mail. Vencido é o pendente com expires_at no passado.';
comment on table private.company_creation_grants is
  'Convite de uso único do Super Admin Master para criar uma companhia, com o nome dela (D36).';
comment on table private.user_devices is
  'Navegador ou instalação. Só vale com verified_at preenchido e revoked_at vazio.';
comment on table private.device_sessions is
  'Sessão de login liberada em um dispositivo. Sair da conta encerra a linha (revoked_at). Revogar o dispositivo também a invalida.';
comment on table private.security_challenges is
  'Código de uso único enviado por e-mail. Usado é o que tem consumed_at preenchido.';
comment on table private.security_events is
  'Histórico de segurança, sem segredos. Só aceita inclusão: não se altera nem se apaga.';
comment on table private.audit_logs is
  'Quem mudou o quê, sem segredos nem dados pessoais. Só aceita inclusão, feita pelo repositório do backend.';
