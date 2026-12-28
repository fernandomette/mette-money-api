-- Etapa 02, card #73: usuário do banco usado pelo backend (decisão D33, spec seção 3).
--
-- `app_backend` não é dono de nenhuma tabela, não ignora RLS e não participa de outro papel, então
-- não tem para onde subir de permissão.
--
-- Nasce sem login e sem senha, porque este arquivo é público. Quem libera a entrada é
-- `npm run db:backend`, que sorteia a senha local e a grava só no `.env`.

-- Papéis valem para o servidor inteiro, não só para este banco: ele pode já existir.
do $$
begin
  if not exists (select from pg_roles where rolname = 'app_backend') then
    create role app_backend nologin;
  end if;
end;
$$;

alter role app_backend
  noinherit nobypassrls nocreatedb nocreaterole noreplication;

-- O mínimo para a rota de verificação: ler o perfil e mudar o nome. O RLS limita às linhas do
-- usuário informado na transação. `updated_at` é do gatilho, e `status`, da administração.
-- Cada card libera aqui, em migration própria, só o que passar a usar.
grant usage on schema public to app_backend;
grant select, update (nome) on public.profiles to app_backend;
