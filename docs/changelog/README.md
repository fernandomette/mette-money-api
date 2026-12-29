# Changelog por card

Cada Pull Request cria **o próprio arquivo** nesta pasta, em vez de editar o `docs/CHANGELOG.md`. Como ninguém escreve no mesmo arquivo, os PRs não entram em conflito por causa do changelog.

## No PR

| Trabalho | Nome do arquivo |
|---|---|
| Card do quadro | `etapa-01-card-14.md` (etapa e card do título do PR) |
| Segundo PR do mesmo card | `etapa-01-card-14-limpeza.md` (final livre) |
| Sem card, quando muda comportamento ou fluxo | um nome curto, ex.: `titulo-dos-prs.md` |

Use letras minúsculas sem acento, números e hífen. O conteúdo é o que aparecerá no changelog:

```md
### Etapa 01 — Telas de acesso (15/12/2026)

- O que mudou, em frases curtas.
```

Confira com `npm run check:changelog`. No GitHub, o check **"Changelog do card"** fica vermelho se faltar o arquivo do card ou se o PR editar o `CHANGELOG.md`.

## Na release

Antes de abrir o PR `Homolog -> Main`, numa branch a partir da `homolog`:

```bash
npm run changelog:release
npm version minor --no-git-tag-version
```

O comando junta os arquivos numa seção nova do `docs/CHANGELOG.md`, com a data de hoje, e apaga os que juntou (para outra data: `npm run changelog:release -- 20/12/2026`). O segundo sobe a versão que a API mostra em `/` (use `patch` se a release só tiver correções). Revise com `git diff` e abra um PR para a `homolog` com o título `chore: changelog da release DD/MM/AAAA`. Depois do merge, abra o `Homolog -> Main`.
