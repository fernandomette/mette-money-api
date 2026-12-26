### Etapa 02 — Ambientes, membros e convites (26/12/2026)

- Tabelas `workspaces` (ambientes) e `workspace_members` (vínculos, com papel `membro`, `admin` ou `proprietario`). Cada ambiente tem exatamente um proprietário, sempre ativo e igual ao `owner_id`: o próprio banco recusa qualquer divergência.
- Convites em `private.workspace_invitations` e autorizações para criar ambiente em `private.workspace_creation_grants`, fora da API. O token é aleatório e só o hash é guardado. Validade de até 7 dias.
- Função interna `private.aceitar_convite`: confere e consome o convite numa única transação. Ainda não é chamada por ninguém; o cadastro por convite (card #6) vai usá-la.
- Acesso negado por padrão nas quatro tabelas, como em `profiles`.
- Testes do T05: convite reutilizado, vencido, revogado ou com outro e-mail é negado sem criar vínculo, e dois aceites ao mesmo tempo criam um vínculo só.
- Pacote `postgres` adicionado só para desenvolvimento: abre as duas conexões do teste de aceites simultâneos.
