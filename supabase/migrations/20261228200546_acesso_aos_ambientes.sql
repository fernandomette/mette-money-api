-- Etapa 02, card #5: quem pode usar cada ambiente (spec seção 3, decisões D33 e D35).
--
-- As duas funções daqui são o único lugar que confere o acesso. As regras de RLS, na migration
-- seguinte, só as chamam; as tabelas financeiras farão o mesmo.
--
-- São `security definer` porque leem `private` e `auth`, que o `app_backend` não alcança, e porque
-- assim não passam pelo RLS de `workspaces` e `workspace_members`: sem isso, a regra de uma tabela
-- chamaria a da outra sem fim. O risco fica contido: `search_path` fixo, nenhum parâmetro diz quem é a
-- pessoa, e só o `app_backend` pode executá-las. Ele nem consegue chamá-las pelo nome, porque não entra
-- no schema `private`; elas funcionam para ele só dentro das regras.

-- A sessão do token foi aprovada em um dispositivo que ainda vale, e o perfil está ativo?
-- Usuário e sessão saem do mesmo token e são conferidos juntos.
create function private.sessao_aprovada() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select from private.device_sessions s
    join private.user_devices d on d.id = s.device_id and d.user_id = s.user_id
    join public.profiles p on p.auth_user_id = s.user_id
    where s.user_id = auth.uid()
      and s.session_id = (auth.jwt() ->> 'session_id')::uuid
      and s.revoked_at is null and s.deleted_at is null and s.expires_at > now()
      and d.verified_at is not null and d.revoked_at is null and d.deleted_at is null
      and p.status = 'ativo' and p.deleted_at is null
  )
$$;

-- Ambientes que a pessoa pode usar agora com um destes papéis. Sem parâmetro, com qualquer papel.
-- Master global não entra: ele só vê dados do ambiente em que também é membro.
create function private.ambientes_liberados(
  p_papeis text[] default array['membro', 'admin', 'proprietario']
) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.workspace_id
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  where (select private.sessao_aprovada())
    and m.user_id = auth.uid()
    and m.role = any (p_papeis)
    and m.status = 'ativo' and m.deleted_at is null
    and w.status = 'ativo' and w.deleted_at is null
$$;

revoke all on function private.sessao_aprovada(), private.ambientes_liberados(text[])
  from public, anon, authenticated, service_role;
grant execute on function private.sessao_aprovada(), private.ambientes_liberados(text[]) to app_backend;

-- O que o backend passa a poder fazer. O RLS limita a quais linhas. Alterar vínculo é pausar
-- (`status`) ou remover (`deleted_at`); papel, ambiente e pessoa do vínculo não mudam por aqui.
grant select on public.workspaces, public.workspace_members to app_backend;
grant update (status, deleted_at) on public.workspace_members to app_backend;

-- O Supabase deixa pronta uma permissão total de `anon`, `authenticated` e `service_role` em todo
-- objeto novo de `public`. Até aqui, cada migration precisava lembrar de retirá-la; agora o objeto já
-- nasce fechado.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;
-- Esta vem do próprio PostgreSQL, que deixa qualquer usuário executar função nova. Só dá para
-- retirá-la para todos os schemas de uma vez.
alter default privileges for role postgres revoke execute on functions from public;
