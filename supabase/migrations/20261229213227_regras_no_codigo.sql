-- Base da D38: gatilhos e funções saem do banco. O que cada um fazia agora está no backend:
--
-- * datas, autoria, auditoria e exclusão lógica: `src/banco/repositorio.ts`
-- * acesso aos ambientes: `src/banco/acesso.ts`
-- * aceite de convite, token e hash: `src/regras/convites.ts` e `src/tokens.ts`
-- * encerrar a sessão ao sair da conta: `POST /api/sair`
--
-- `DELETE` e a alteração dos históricos continuam recusados para o backend, agora por falta de
-- permissão. Mudança feita direto no banco, fora do backend, não gera mais autor nem auditoria.

-- Os gatilhos de cada tabela saem junto com a função que chamam. Sem `cascade`: se sobrar algum uso
-- desconhecido, a migration falha em vez de apagá-lo.
drop trigger encerrar_sessao_do_dispositivo on auth.sessions;
drop trigger conferir_sessao on private.device_sessions;
drop trigger somente_inclusao on private.security_events;
drop trigger somente_inclusao on private.audit_logs;

do $$
declare
  v_tabela text;
  v_gatilho text;
begin
  foreach v_tabela in array array[
    'public.profiles', 'public.workspaces', 'public.workspace_members',
    'private.user_privileges', 'private.workspace_invitations', 'private.workspace_creation_grants',
    'private.user_devices', 'private.device_sessions', 'private.security_challenges'
  ] loop
    foreach v_gatilho in array array['set_updated_at', 'registrar_autoria', 'auditar', 'sem_exclusao'] loop
      execute format('drop trigger %I on %s', v_gatilho, v_tabela);
    end loop;
  end loop;
end;
$$;

drop function
  private.set_updated_at(), private.registrar_autoria(), private.auditar(), private.recusar_exclusao(),
  private.recusar_alteracao(), private.conferir_sessao(), private.encerrar_sessao_do_dispositivo(),
  private.ambientes_liberados(text[]), private.sessao_aprovada(),
  private.aceitar_convite(text), private.gerar_token(), private.hash_token(text);

comment on table private.audit_logs is
  'Quem mudou o quê, sem segredos nem dados pessoais. Só aceita inclusão, feita pelo repositório do backend.';

-- ---------------------------------------------------------------------------
-- Permissões do backend: só o que o código de hoje usa
-- ---------------------------------------------------------------------------

-- Estas colunas o repositório preenche em toda gravação. `created_at`, `created_by`, chave primária e
-- ambiente da linha não entram em nenhuma lista: depois de criadas, não mudam.
grant usage on schema private to app_backend;

grant update (updated_at, updated_by) on public.profiles to app_backend;

-- `status` e `deleted_at` já eram permitidos no card #5.
grant insert, update (deleted_by, updated_at, updated_by) on public.workspace_members to app_backend;

-- Aceitar convite. O hash do token pode ser procurado, mas não alterado.
grant select, update (status, updated_at, updated_by) on private.workspace_invitations to app_backend;

-- Conferir a sessão aprovada e encerrá-la ao sair. O hash da credencial do aparelho não é lido.
grant select (id, user_id, verified_at, revoked_at, deleted_at) on private.user_devices to app_backend;
grant select, update (revoked_at, updated_at, updated_by) on private.device_sessions to app_backend;

-- Só incluir: nem ler, nem alterar, nem apagar.
grant insert on private.audit_logs to app_backend;
