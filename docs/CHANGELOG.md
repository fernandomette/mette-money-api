# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

O que ainda não foi lançado fica em [`docs/changelog/`](changelog/README.md), um arquivo por card. `npm run changelog:release` junta tudo aqui.

## [Release 25/12/2026] (homolog -> main)

### Changelog por card (19/12/2026)

- Cada PR passa a criar o próprio arquivo em `docs/changelog/`, em vez de editar o `docs/CHANGELOG.md`: PRs em paralelo deixam de entrar em conflito por causa do changelog.
- `npm run changelog:release` junta os arquivos numa seção nova do `CHANGELOG.md` antes do PR `Homolog -> Main`; `npm run check:changelog` confere o formato.
- Check "Changelog do card" no GitHub: vermelho se faltar o arquivo do card ou se o PR editar o `CHANGELOG.md`.
- Histórico corrigido: entradas já lançadas saíram de "Não lançado" e foram para a release do PR #63.

### Padrão de título dos PRs (14/12/2026)

- Novo workflow `.github/workflows/titulo-pr.yml` (check "Título no padrão"): confere se o título do PR segue `<tipo>: Etapa XX - Card #N / <título>`, `release: Homolog -> Main`, `sync: Main -> Homolog` ou `fix|test|refactor|chore|docs|ci: <título>` (trabalho sem card; `feat` sempre tem card).
- Padrão registrado no `AGENTS.md`, no modelo de PR e no README.

### Título das releases (15/12/2026)

- O check "Título no padrão" passa a aceitar `Homolog -> Main` (sem o prefixo `release:`) como título das releases.
- Padrão da descrição da release registrado no `AGENTS.md` e no README: um item por PR que entra (título, resumo e labels), e o PR leva as labels de todos esses PRs mais `Release`.

## [Release 14/12/2026] - PR #63 (homolog -> main)

- Branches mescladas passam a ser apagadas automaticamente (*Automatically delete head branches*); `main` e `homolog` são preservadas pelos rulesets.
- Label `Release` criada para os PRs `homolog -> main`.

### Ajustes na revisão automática de PR (14/12/2026)

- Lint passa a rodar quando o repositório tem só um dos formatos de configuração do ESLint (antes era dado como "não rodou").
- Comentários comuns no PR não cancelam mais uma revisão em andamento; só um push novo cancela.
- Comentários da revisão citam sempre o ID exato do roteiro; o resumo das checagens aparece também no log.
- O revisor só comenta: edição, commit e push ficam bloqueados e a API do GitHub é usada só para leitura.

## [Release 14/12/2026] - PR #59 (homolog -> main)

Segundo release do repositório. PR entregue: #58.

### Revisão automática de PR (14/12/2026)

- Roteiro de revisão do tech lead em `docs/REVISOR_DE_PR.md`: etapas, IDs, tipo e severidade de cada verificação.
- Workflow `.github/workflows/revisao-pr.yml`: a cada PR aberto ou atualizado (e com `@claude revise`), roda as checagens automáticas e o Claude comenta nas linhas do código seguindo o roteiro. Não aprova nem faz merge.
- Requer o app Claude do GitHub instalado e o secret `CLAUDE_CODE_OAUTH_TOKEN`.

## [Release 14/12/2026] - PR #56 (homolog -> main)

Primeiro release do repositório. Issue entregue: #1.

### Criação do repositório (14/12/2026)

- Repositório separado do frontend: o Mette Money passa a ter dois repositórios (`mette-money-app` e `mette-money-api`).
- Configuração do Supabase local trazida do app (`supabase/config.jsonc`, `project_id` = `mette-money-api`, analytics desativado no Windows) e seed fictício.
- Mesmas proteções do app: verificador de segredos, hooks pre-commit e pre-push, `.gitattributes`, `SECURITY.md`, template de PR.
- Branches `main` e `homolog` protegidas por rulesets (somente PR, sem force push, sem exclusão).
- Regra de compatibilidade da API com o frontend registrada no README e no `AGENTS.md`.
- Revisão do PR #7: um único `.env` organizado por seções, `supabase/.gitignore` redundante removido e `supabase/config.jsonc` enxuto (500 para 222 linhas).
