# Mette Money API - instruções para agentes

Este repositório contém o banco de dados (Supabase/PostgreSQL), as regras de acesso (RLS), as funções transacionais (RPC) e o backend Node do Mette Money.
A especificação e o roadmap ficam no repositório do frontend: `fernandomette/mette-money-app` (`docs/METTE_MONEY_PROJECT_SPEC.mdx` e `docs/METTE_MONEY_IMPLEMENTATION_ROADMAP.mdx`). Leia-os antes de implementar e preserve as decisões D01-D32.

## Regras do projeto

- Execute **uma etapa do roadmap por vez**. Não avance sem cumprir o critério de aceite/gate da etapa atual.
- Fase atual: **somente local**. Não executar `supabase link`, `db push`, deploy, nem conectar Netlify, DNS ou SMTP externo.
- Somente dados fictícios. Nunca credenciais, tokens ou dados financeiros reais no repositório, em seeds, logs ou testes.
- Dinheiro em inteiros de unidades mínimas (centavos); nunca ponto flutuante. Cotações com decimal exato.
- Operações financeiras críticas via RPC transacional com idempotência e `expected_version`.
- RLS default deny em toda tabela; testar acesso cruzado entre ambientes.
- A secret key do Supabase é usada somente no backend; nunca exposta ao frontend.
- Não executar comandos destrutivos (`supabase db reset`, `git push --force`, etc.) sem aprovação.
- Não declarar testes aprovados sem executá-los. Ao concluir uma tarefa: registrar a mudança em `docs/changelog/`.
- Conflito com a especificação: registrar divergência e pedir decisão antes de alterar regra financeira aprovada.

## Compatibilidade com o frontend

O frontend (`mette-money-app`) é publicado separadamente e valida as respostas com Zod.

- **Nunca** remover ou renomear tabela, coluna, parâmetro ou campo de retorno que o frontend usa.
- Mudanças são aditivas: novos campos e novas RPCs podem ser criados a qualquer momento.
- Para retirar algo: (1) o frontend deixa de usar e é publicado; (2) só então a API remove, em outro PR.
- Toda mudança de contrato é descrita no PR e no arquivo dele em `docs/changelog/`.

## Fluxo Git obrigatório (Pull Request)

Branches permanentes: `main` (produção) e `homolog` (homologação). Ambas protegidas: só recebem PR.

- **Normal** (Feature, Fix, Documentation): criar a branch a partir da `homolog` e abrir PR para a `homolog`.
- **Urgente** (HotFix, HotFeature): criar a branch a partir da `main` e abrir PR para a `main`; depois abrir PR `main -> homolog` para sincronizar.
- **Release**: PR `homolog -> main`, aberto periodicamente, com a lista do que entra.
- Prefixos de branch: `feat/`, `fix/`, `hotfix/`, `docs/`, `chore/`, `test/`, `refactor/`.
- **Título do PR** (conferido pelo check "Título no padrão"): `<tipo>: Etapa XX - Card #N / <título>`, ex.: `feat: Etapa 01 - Card #10 / componentes base de interface`. Release: `Homolog -> Main` (descrição com um item por PR que entra: título, resumo e labels; o PR leva as labels de todos esses PRs mais `Release`). Sincronização: `sync: Main -> Homolog`. Sem card (ex.: HotFix urgente): `fix|test|refactor|chore|docs|ci: <título>`; `feat` sempre tem card. Tipos: `feat`, `fix`, `docs`, `chore`, `ci`, `test`, `refactor`. Fonte da regra: `.github/workflows/titulo-pr.yml` (se mudar, mude lá primeiro).
- Ao terminar: `git push -u origin <branch>` e `gh pr create --base <homolog|main>`, descrição em português, referenciando a issue.
- **Changelog**: cada PR cria o próprio arquivo em `docs/changelog/` (ex.: `etapa-01-card-14.md`) e **não** edita o `docs/CHANGELOG.md`. Antes da release, `npm run changelog:release` junta os arquivos, em um PR `chore: changelog da release DD/MM/AAAA` para a `homolog`. Regras: `docs/changelog/README.md`.
- **Nunca** fazer merge do PR: o responsável revisa e faz o merge.
- **Nunca** apagar a branch `homolog`.
- Tags de versão somente depois do merge na `main`.

## Commands

```bash
npm run db:start            # Supabase local (Docker)
npm run db:status           # URLs e chaves locais
npm run db:test             # testes do banco (pgTAP)
npm test                    # testes unitários (Vitest, sem banco)
npm run test:integracao     # testes de integração (Vitest + Supabase local ligado)
npm run check:secrets
npx supabase migration new <nome>
```
