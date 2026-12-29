### Versão da API no ar (29/12/2026)

- Abrir o endereço da API sem rota (`/` ou `/api`) mostra que ela está no ar, a versão e o commit (`name`, `status`, `version` e `commit`). Não pede login.
- A versão vem do `package.json`, que passa a `0.2.0` (Etapa 02) e sobe a cada release.
- Toda resposta de erro ganha o campo `version`, ao lado de `erro`. O resto das rotas não mudou.
- Regra nova no `CLAUDE.md`: todo nome criado no código é em inglês.
