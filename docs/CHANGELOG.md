# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Ajustes na revisão automática de PR (14/12/2026)

- Lint passa a rodar quando o repositório tem só um dos formatos de configuração do ESLint (antes era dado como "não rodou").
- Comentários comuns no PR não cancelam mais uma revisão em andamento; só um push novo cancela.
- Comentários da revisão citam sempre o ID exato do roteiro; o resumo das checagens aparece também no log.
- O revisor só comenta: edição, commit e push ficam bloqueados e a API do GitHub é usada só para leitura.

### Revisão automática de PR (14/12/2026)

- Roteiro de revisão do tech lead em `docs/REVISOR_DE_PR.md`: etapas, IDs, tipo e severidade de cada verificação.
- Workflow `.github/workflows/revisao-pr.yml`: a cada PR aberto ou atualizado (e com `@claude revise`), roda as checagens automáticas e o Claude comenta nas linhas do código seguindo o roteiro. Não aprova nem faz merge.
- Requer o app Claude do GitHub instalado e o secret `CLAUDE_CODE_OAUTH_TOKEN`.

### Criação do repositório (14/12/2026)

- Repositório separado do frontend: o Mette Money passa a ter dois repositórios (`mette-money-app` e `mette-money-api`).
- Configuração do Supabase local trazida do app (`supabase/config.jsonc`, `project_id` = `mette-money-api`, analytics desativado no Windows) e seed fictício.
- Mesmas proteções do app: verificador de segredos, hooks pre-commit e pre-push, `.gitattributes`, `SECURITY.md`, template de PR.
- Branches `main` e `homolog` protegidas por rulesets (somente PR, sem force push, sem exclusão).
- Regra de compatibilidade da API com o frontend registrada no README e no `AGENTS.md`.
