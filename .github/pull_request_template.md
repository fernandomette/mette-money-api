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
- [ ] Nenhum gatilho, função SQL ou RLS novo: a regra está no código (D38); acesso cruzado entre companhias e ambientes testado
- [ ] Dados só pelo backend com Drizzle e usuário `app_backend`; `anon` e `authenticated` sem acesso às tabelas (D33)
- [ ] Operação financeira crítica com transação, trava, idempotência, `expected_version` e teste de concorrência (D34)
- [ ] Nenhum `DELETE`; colunas de autoria e exclusão lógica e auditoria em toda tabela nova (D35)
- [ ] Compatível com o frontend atual: nenhuma rota, campo, parâmetro ou retorno removido ou renomeado
- [ ] Testes passam (`npm test` e, com banco, `npm run db:test`)
- [ ] Decisões D01-D38 preservadas (ou divergência registrada para decisão)
- [ ] Arquivo do card criado em `docs/changelog/` (ex.: `etapa-01-card-14.md`), sem editar o `docs/CHANGELOG.md`
