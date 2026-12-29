-- Etapa 02, card #79: a companhia fica acima do ambiente, e o papel é dela (decisão D36, spec seção 3).
--
-- Antes, o acesso vinha do vínculo com o ambiente (membro, admin ou proprietário). Agora:
--
-- * `company_members.role` diz se a pessoa é administradora ou membro daquela companhia.
-- * Administrador alcança todos os ambientes da companhia, sem precisar de vínculo com cada um.
-- * Membro alcança só os ambientes em que tem linha em `workspace_members`.
--
-- As regras de RLS que usam as funções daqui estão na migration seguinte.

-- ---------------------------------------------------------------------------
-- Autoria, auditoria e bloqueio de exclusão (D35)
-- ---------------------------------------------------------------------------

create trigger set_updated_at before update on public.companies
  for each row execute function private.set_updated_at();
create trigger registrar_autoria before insert or update on public.companies
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on public.companies
  for each row execute function private.auditar('id', 'nome,status');
create trigger sem_exclusao before delete or truncate on public.companies
  for each statement execute function private.recusar_exclusao();

create trigger set_updated_at before update on public.company_members
  for each row execute function private.set_updated_at();
create trigger registrar_autoria before insert or update on public.company_members
  for each row execute function private.registrar_autoria();
create trigger auditar after insert or update on public.company_members
  for each row execute function private.auditar('company_id,user_id', 'company_id,user_id,role,status');
create trigger sem_exclusao before delete or truncate on public.company_members
  for each statement execute function private.recusar_exclusao();

-- A lista do gatilho ganha as colunas novas.
drop trigger auditar on public.workspaces;
create trigger auditar after insert or update on public.workspaces
  for each row execute function private.auditar(
    'id', 'company_id,nome,tipo,owner_id,base_currency,timezone,status,inativado_por,inativado_pelo_master');

-- ---------------------------------------------------------------------------
-- Linhas que já existiam
-- ---------------------------------------------------------------------------

-- Uma companhia para cada ambiente, com o mesmo nome. Juntar ambientes na mesma companhia daria a um
-- administrador acesso a ambientes que ele não alcançava.
update public.workspaces set
  company_id = gen_random_uuid(),
  -- Não se sabe quem inativou: por segurança, só o Master reativa.
  inativado_pelo_master = status = 'inativo';

insert into public.companies (id, nome) select company_id, nome from public.workspaces;

-- Proprietário e admin do ambiente viram administradores da companhia. Vínculo inativo ou apagado
-- continua sem dar acesso.
insert into public.company_members (company_id, user_id, role, status, deleted_at)
select w.company_id, m.user_id,
  case when m.role = 'membro' then 'membro' else 'administrador' end, m.status, m.deleted_at
from public.workspace_members m join public.workspaces w on w.id = m.workspace_id;

-- O proprietário deixou de existir. A chave precisa sair antes das colunas e do índice em que se apoia,
-- o que a migration seguinte faz.
alter table public.workspaces drop constraint workspaces_owner_e_proprietario;

comment on table public.companies is
  'Companhia: agrupa ambientes e pessoas. Uma nunca enxerga outra. É inativada, nunca apagada de verdade.';
comment on table public.company_members is
  'Vínculo de uma pessoa com uma companhia, com o papel dela. Pode não sobrar nenhum administrador.';
comment on table public.workspace_members is
  'Ambientes liberados para cada membro da companhia. Administrador não precisa de linha aqui.';
comment on column public.workspaces.owner_id is
  'Sem uso desde o card #79: quem criou está em created_by. Guardada só como histórico.';
comment on column public.workspace_members.role is
  'Sem uso desde o card #79: o papel está em company_members. Guardada só como histórico.';

-- ---------------------------------------------------------------------------
-- Quem alcança o quê
-- ---------------------------------------------------------------------------

-- Companhias em que a pessoa pode agir agora com um destes papéis. Sem parâmetro, com qualquer papel.
-- Exige sessão aprovada, perfil, vínculo e companhia ativos e não apagados. O Master não entra: nas
-- companhias em que participa, vale o papel que ele tem nelas.
create function private.companhias_liberadas(
  p_papeis text[] default array['administrador', 'membro']
) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.company_id
  from public.company_members m
  join public.companies c on c.id = m.company_id
  where (select private.sessao_aprovada())
    and m.user_id = auth.uid()
    and m.role = any (p_papeis)
    and m.status = 'ativo' and m.deleted_at is null
    and c.status = 'ativo' and c.deleted_at is null
$$;

-- Ambientes que a pessoa pode usar agora com um destes papéis na companhia. Continua sendo o único
-- lugar que decide o acesso aos dados do ambiente.
create or replace function private.ambientes_liberados(
  p_papeis text[] default array['administrador', 'membro']
) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select w.id
  from public.workspaces w
  where w.status = 'ativo' and w.deleted_at is null
    and (
      'administrador' = any (p_papeis)
        and w.company_id in (select private.companhias_liberadas(array['administrador']))
      or 'membro' = any (p_papeis)
        and w.company_id in (select private.companhias_liberadas(array['membro']))
        and w.id in (
          select m.workspace_id from public.workspace_members m
          where m.user_id = auth.uid() and m.status = 'ativo' and m.deleted_at is null)
    )
$$;

-- ---------------------------------------------------------------------------
-- Quem inativou o ambiente
-- ---------------------------------------------------------------------------

create function private.eh_master() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select from private.user_privileges v join public.profiles p using (auth_user_id)
    where v.auth_user_id = auth.uid() and v.is_admin and v.deleted_at is null
      and p.status = 'ativo' and p.deleted_at is null
  )
$$;

-- Ambiente inativado pelo Master só volta pelo Master, mesmo que o administrador o tenha criado. As duas
-- colunas são do banco: o valor enviado no comando é ignorado.
--
-- Inativação que não veio do administrador que criou o ambiente conta como do Master, inclusive a feita
-- direto no banco, sem usuário. O Master que inativa o próprio ambiente, na companhia que administra,
-- age como administrador comum.
create function private.situacao_do_ambiente() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ator uuid := auth.uid();
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    new.inativado_por := old.inativado_por;
    new.inativado_pelo_master := old.inativado_pelo_master;
    return new;
  end if;

  if new.status = 'ativo' then
    if tg_op = 'UPDATE' and old.inativado_pelo_master and v_ator is not null and not private.eh_master() then
      raise exception 'ambiente_inativado_pelo_master' using errcode = 'insufficient_privilege';
    end if;
    new.inativado_por := null;
    new.inativado_pelo_master := false;
    return new;
  end if;

  new.inativado_por := v_ator;
  new.inativado_pelo_master := not (
    new.created_by is not distinct from v_ator
    and exists (
      select from public.company_members m
      where m.company_id = new.company_id and m.user_id = v_ator
        and m.role = 'administrador' and m.status = 'ativo' and m.deleted_at is null
    )
  );
  return new;
end;
$$;

-- Os gatilhos rodam em ordem alfabética: este vem depois de `registrar_autoria`, que preenche `created_by`.
create trigger situacao_do_ambiente before insert or update on public.workspaces
  for each row execute function private.situacao_do_ambiente();

-- ---------------------------------------------------------------------------
-- O Master não entra sozinho na companhia de outra pessoa
-- ---------------------------------------------------------------------------

-- Vale para qualquer papel, porque membro também vê dados financeiros. O Master só ganha acesso para si
-- mesmo em dois casos: a companhia é dele (ele a criou e nunca houve outra pessoa nela) ou ele acabou de
-- aceitar, nesta transação, o convite de um administrador dela. Sair ou perder papel é sempre livre.
create function private.conferir_entrada_do_master() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid()
    or new.status <> 'ativo' or new.deleted_at is not null
    or not private.eh_master()
  then
    return new;
  end if;

  -- Já tinha este acesso: nada a ganhar.
  if tg_op = 'UPDATE' and old.status = 'ativo' and old.deleted_at is null
    and old.company_id = new.company_id and old.user_id = new.user_id
    and new.role in (old.role, 'membro')
  then
    return new;
  end if;

  if exists (select from public.companies where id = new.company_id and created_by = new.user_id)
    and not exists (
      select from public.company_members where company_id = new.company_id and user_id <> new.user_id)
  then
    return new;
  end if;

  if exists (
    select from private.workspace_invitations i
    join public.workspaces w on w.id = i.workspace_id
    join auth.users u on u.id = new.user_id and lower(btrim(u.email)) = i.email
    join public.company_members a on a.company_id = w.company_id and a.user_id = i.created_by
    where w.company_id = new.company_id
      and i.status = 'aceito' and i.deleted_at is null
      and i.updated_by = new.user_id and i.updated_at = now()
      and (i.role = 'admin' or new.role = 'membro')
      and a.user_id <> new.user_id
      and a.role = 'administrador' and a.status = 'ativo' and a.deleted_at is null
  ) then
    return new;
  end if;

  raise exception 'master_sem_convite' using errcode = 'insufficient_privilege';
end;
$$;

create trigger conferir_entrada_do_master before insert or update on public.company_members
  for each row execute function private.conferir_entrada_do_master();

-- ---------------------------------------------------------------------------
-- Convite
-- ---------------------------------------------------------------------------

-- O mínimo para o convite atual, que ainda é para um ambiente, funcionar com as companhias. O card #6 a
-- substitui pelo convite para a companhia, no backend. O que muda aqui:
--
-- * A companhia também precisa estar ativa e não apagada.
-- * O convite cria o vínculo com a companhia; papel `admin` no convite vira administrador dela.
-- * Só o membro ganha vínculo com o ambiente. Quem já é membro ativo da companhia pode receber outro.
create or replace function private.aceitar_convite(p_token text) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_company_id uuid;
  v_role text;
begin
  -- Conferir e consumir no mesmo comando. Em dois aceites simultâneos, o segundo espera o
  -- primeiro terminar, vê que o convite não está mais pendente e não encontra nada.
  update private.workspace_invitations i
  set status = 'aceito'
  from public.workspaces w, public.companies c, public.profiles p, auth.users u
  where i.token_hash = private.hash_token(p_token)
    and i.status = 'pendente' and i.deleted_at is null
    and i.expires_at > now()
    and w.id = i.workspace_id and w.status = 'ativo' and w.deleted_at is null
    and c.id = w.company_id and c.status = 'ativo' and c.deleted_at is null
    and p.auth_user_id = auth.uid() and p.status = 'ativo' and p.deleted_at is null
    and u.id = p.auth_user_id and u.email_confirmed_at is not null
    and lower(btrim(u.email)) = i.email
  returning i.workspace_id, w.company_id, case i.role when 'admin' then 'administrador' else 'membro' end
  into v_workspace_id, v_company_id, v_role;

  -- Um erro só para todos os motivos: não revela se o token existe nem de quem é.
  if not found then
    raise exception 'convite_invalido';
  end if;

  -- Quem já tem vínculo, mesmo inativo ou apagado, não muda de papel nem volta por convite. O erro
  -- desfaz o consumo.
  insert into public.company_members (company_id, user_id, role)
  values (v_company_id, auth.uid(), v_role)
  on conflict (company_id, user_id) do nothing;
  if not found and (v_role <> 'membro' or not exists (
    select from public.company_members
    where company_id = v_company_id and user_id = auth.uid()
      and role = 'membro' and status = 'ativo' and deleted_at is null))
  then
    raise exception 'vinculo_ja_existe';
  end if;

  if v_role = 'membro' then
    insert into public.workspace_members (workspace_id, user_id)
    values (v_workspace_id, auth.uid())
    on conflict (workspace_id, user_id) do nothing;
    if not found then
      raise exception 'vinculo_ja_existe';
    end if;
  end if;

  return v_workspace_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------

revoke all on function
  private.companhias_liberadas(text[]), private.eh_master(),
  private.situacao_do_ambiente(), private.conferir_entrada_do_master()
  from public, anon, authenticated, service_role;
-- Chamada só por dentro das regras, como as duas do card #5.
grant execute on function private.companhias_liberadas(text[]) to app_backend;

-- O que o backend passa a poder fazer. O RLS limita a quais linhas. Papel, companhia e pessoa do vínculo
-- não mudam por aqui; nome e situação da companhia são do Master (painel, card próprio).
grant select on public.companies, public.company_members to app_backend;
grant update (status, deleted_at) on public.company_members to app_backend;
grant insert (company_id, nome, base_currency, timezone), update (status) on public.workspaces to app_backend;
