### Etapa 02 - Cadastro somente por convite (30/12/2026)

- Só entra quem recebeu convite. O cadastro público do Supabase foi desligado, e a conta é criada pelo backend.
- O administrador da companhia convida pelo e-mail, com o papel e, para membro, os ambientes. O Super Admin Master convida para criar uma companhia, e cada convite cria uma só (T36).
- O convite passa a ser da companhia, não mais do ambiente. É só para quem ainda não está na lista: quem já está não recebe convite.
- Convite novo cancela o anterior do mesmo e-mail só na mesma companhia. Se nenhum ambiente estiver ativo ao abrir o link, o convite é revogado.
- Lista de usuários da companhia, com os convites pendentes, revogados e vencidos separados. O administrador pode cancelar um convite.
- Senha: mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial.
- Rotas novas: `/api/sign-up`, `/api/invitations`, `/api/invitations/lookup`, `/api/invitations/accept`, `/api/invitations/revoke`, `/api/master/invitations`, `/api/company-users` e `/api/workspaces`.
- Nesta fase, o e-mail do convite chega ao Mailpit, a caixa de teste local.
- Migrations refeitas sem o que não tinha mais uso: `workspace_invitations`, `workspace_creation_grants`, `workspaces.owner_id` e `workspace_members.role`. O banco local precisa ser recriado.
- `AGENTS.md` ganha a tabela com os três perfis: Super Admin Master, administrador da companhia e membro.
