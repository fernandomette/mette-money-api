### Changelog por card (19/12/2026)

- Cada PR passa a criar o próprio arquivo em `docs/changelog/`, em vez de editar o `docs/CHANGELOG.md`: PRs em paralelo deixam de entrar em conflito por causa do changelog.
- `npm run changelog:release` junta os arquivos numa seção nova do `CHANGELOG.md` antes do PR `Homolog -> Main`; `npm run check:changelog` confere o formato.
- Check "Changelog do card" no GitHub: vermelho se faltar o arquivo do card ou se o PR editar o `CHANGELOG.md`.
- Histórico corrigido: entradas já lançadas saíram de "Não lançado" e foram para a release do PR #63.
