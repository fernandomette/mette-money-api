### PRs do Dependabot (29/12/2026)

- O check "Título no padrão" aceita `chore(deps): <título>` e `chore(deps-dev): <título>`, o formato que o Dependabot usa.
- A revisão automática passa a rodar também nos PRs do Dependabot. Ela não instala nem executa o pacote novo: lê a mudança, o `npm audit` e o resultado do CI.
- Exige o secret `CLAUDE_CODE_OAUTH_TOKEN` cadastrado também na área "Dependabot" dos secrets do repositório.
