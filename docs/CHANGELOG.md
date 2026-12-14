# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Criação do repositório (14/12/2026)

- Repositório separado do frontend: o Mette Money passa a ter dois repositórios (`mette-money-app` e `mette-money-api`).
- Configuração do Supabase local trazida do app (`supabase/config.jsonc`, `project_id` = `mette-money-api`, analytics desativado no Windows) e seed fictício.
- Mesmas proteções do app: verificador de segredos, hooks pre-commit e pre-push, `.gitattributes`, `SECURITY.md`, template de PR.
- Branches `main` e `homolog` protegidas por rulesets (somente PR, sem force push, sem exclusão).
- Regra de compatibilidade da API com o frontend registrada no README e no `AGENTS.md`.
