<!-- Título do PR: <tipo>: Etapa XX - Card #N / <título>. Ex.: feat: Etapa 01 - Card #10 / componentes base de interface -->

## O que muda

<!-- Resumo em poucas linhas: o que foi feito e por quê. Etapa do roadmap e issue (ex.: Refs fernandomette/mette-money-app#12). -->

## Destino

<!-- Normal (Feature, Fix, Documentation): PR para `homolog`. Urgente (HotFix, HotFeature): PR para `main` + PR de sincronização `main -> homolog`. -->

## Como testar

<!-- Comandos ou passos para conferir a mudança localmente. -->

## Checklist de revisão

- [ ] Nenhum `.env*` (exceto `.env.example`), planilha, backup, dump ou chave na lista de arquivos
- [ ] Apenas dados fictícios em seeds, testes e exemplos
- [ ] Nenhum e-mail, nome, valor ou URL real em código ou documentação
- [ ] RLS ativo e negando por padrão em toda tabela nova; acesso cruzado entre ambientes testado
- [ ] Compatível com o frontend atual: nenhum campo, parâmetro ou retorno removido ou renomeado
- [ ] Testes passam (`npm test` e, com banco, `npm run db:test`)
- [ ] Regras financeiras D01-D32 preservadas (ou divergência registrada para decisão)
- [ ] Arquivo do card criado em `docs/changelog/` (ex.: `etapa-01-card-14.md`), sem editar o `docs/CHANGELOG.md`
