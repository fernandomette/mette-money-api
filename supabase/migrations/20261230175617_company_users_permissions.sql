-- Card #89: o administrador da companhia troca o tipo de uma pessoa (administrador da companhia ou membro).
-- O resto da gestão usa permissões que o backend já tem.
grant update (role) on public.company_members to app_backend;
