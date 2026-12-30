### Etapa 02 - Gestão de usuários da companhia (30/12/2026)

- O administrador da companhia cuida de quem já está na lista, sem convite novo. Rotas novas: `POST /api/company-users/status` (habilita e desativa), `/role` (troca entre administrador da companhia e membro) e `/workspaces` (define os ambientes do membro).
- Desativar substitui retirar: a pessoa continua na lista e volta pelo cadastro. Ambiente desabilitado também volta, pelo mesmo vínculo.
- Quem o Super Admin Master desativou no sistema inteiro não é habilitado pelo administrador da companhia.
- Ninguém muda a si mesmo, e dois pedidos ao mesmo tempo não deixam o acesso pela metade.
- `GET /api/company-users` ganha campos, sem mudar os que existiam: `workspaces` (todos os ambientes da companhia), `accountStatus` em cada pessoa e `status` em cada ambiente da pessoa.
- Migration: o `app_backend` passa a poder alterar `company_members.role`.
- `CLAUDE.md`: os perfis são sempre citados pelo nome completo.
