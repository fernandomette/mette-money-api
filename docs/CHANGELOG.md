# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

- Branches mescladas passam a ser apagadas automaticamente (*Automatically delete head branches*); `main` e `homolog` são preservadas pelos rulesets.
- Label `Release` criada para os PRs `homolog -> main`.

## [Release 14/12/2026] - PR #56 (homolog -> main)

Primeiro release do repositório. Issue entregue: #1.

### Criação do repositório (14/12/2026)

- Repositório separado do frontend: o Mette Money passa a ter dois repositórios (`mette-money-app` e `mette-money-api`).
- Configuração do Supabase local trazida do app (`supabase/config.jsonc`, `project_id` = `mette-money-api`, analytics desativado no Windows) e seed fictício.
- Mesmas proteções do app: verificador de segredos, hooks pre-commit e pre-push, `.gitattributes`, `SECURITY.md`, template de PR.
- Branches `main` e `homolog` protegidas por rulesets (somente PR, sem force push, sem exclusão).
- Regra de compatibilidade da API com o frontend registrada no README e no `AGENTS.md`.
- Revisão do PR #7: um único `.env` organizado por seções, `supabase/.gitignore` redundante removido e `supabase/config.jsonc` enxuto (500 para 222 linhas).
