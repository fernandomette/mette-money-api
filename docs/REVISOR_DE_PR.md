# Mette Money — Roteiro do revisor de Pull Request

> Roteiro de um tech lead criterioso para revisar PRs abertos em `fernandomette/mette-money-app` e `fernandomette/mette-money-api`.
> Escrito para ser seguido à mão hoje e **automatizado depois**: cada verificação tem um ID fixo, um tipo e uma severidade.

---

## Revisão automática

Este roteiro é usado pela revisão automática (`.github/workflows/revisao-pr.yml`), presente nos dois repositórios:

- **Quando roda:** PR aberto, reaberto, com commits novos ou que saiu de rascunho. Releases `homolog -> main` e sincronizações `main -> homolog` ficam de fora. Para pedir de novo, comente `@claude revise` no PR (só o dono do repositório consegue disparar).
- **O que faz:** roda as checagens automáticas da Etapa 3, segue as Etapas 1 a 10, comenta nas linhas do código com o ID do item e publica um resumo com o veredito.
- **O que não faz:** não corrige código (só aponta o problema e sugere), não aprova, não faz merge, não roda Supabase local nem teste manual. Esses itens aparecem no resumo como "REVISAR (humano)".

Mudou um critério? Altere este arquivo no repositório: a próxima revisão já usa a versão nova.

---

## Como ler este documento

Cada verificação tem:

| Campo | Significado |
|---|---|
| **ID** | Código fixo (ex.: `E2.03`). Use-o no comentário do PR e, no futuro, no script. |
| **Tipo** | `AUTO` = dá para checar por comando/API. `SEMI` = comando ajuda, mas alguém precisa julgar. `MANUAL` = leitura humana. |
| **Severidade** | `BLOQUEANTE` = não aprova. `IMPORTANTE` = pede mudança, salvo justificativa escrita. `SUGESTÃO` = melhoria, não impede. |
| **Como verificar** | Comando ou pergunta objetiva. Comandos assumem PowerShell e `gh` autenticado. |

**Regra de parada:** as etapas rodam em ordem. Se uma etapa tiver item `BLOQUEANTE` reprovado, o revisor registra e pode parar ali: não vale revisar a lógica de um PR que nem passa no CI ou que aponta para a branch errada.

**Variáveis usadas nos comandos:**

```powershell
$REPO = "fernandomette/mette-money-app"   # ou mette-money-api
$PR   = 21
```

---

## Etapa 0 — Listar e escolher os PRs

Objetivo: saber o que está aberto e em que ordem revisar.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E0.01 | Listar PRs abertos nos dois repositórios | AUTO | — | `gh pr list -R $REPO --state open` |
| E0.02 | Priorizar: HotFix/HotFeature → PRs que outros dependem → mais antigos | MANUAL | — | Olhar labels e datas da listagem |
| E0.03 | Ignorar rascunhos (draft), salvo pedido do autor | AUTO | — | `gh pr list -R $REPO --state open --json number,isDraft` |
| E0.04 | PRs relacionados entre app e api são revisados juntos | MANUAL | IMPORTANTE | Descrição cita o PR do outro repo? |

---

## Etapa 1 — Metadados e higiene do PR

Objetivo: o PR está no lugar certo, com nome, descrição e rastreabilidade corretos.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E1.01 | Branch base correta: Feature/Fix/Documentation → `homolog`; HotFix/HotFeature → `main`; Release → `homolog → main` | AUTO | BLOQUEANTE | `gh pr view $PR -R $REPO --json baseRefName,headRefName,labels` |
| E1.02 | Nunca PR com origem `main` ou `homolog` (exceto release e sincronização `main → homolog`) | AUTO | BLOQUEANTE | `headRefName` da E1.01 |
| E1.03 | Prefixo de branch válido: `feat/`, `fix/`, `hotfix/`, `docs/`, `chore/`, `test/`, `refactor/` | AUTO | IMPORTANTE | `headRefName` casa com `^(feat|fix|hotfix|docs|chore|test|refactor)/` |
| E1.04 | Exatamente uma label de tipo (Feature, Fix, Documentation, HotFix, HotFeature) | AUTO | IMPORTANTE | `labels` da E1.01 |
| E1.05 | Label coerente com o prefixo da branch (ex.: `fix/` com label Fix) | AUTO | SUGESTÃO | Comparar E1.03 × E1.04 |
| E1.06 | Título claro, no imperativo, em português, sem "WIP"/"teste"/"ajustes" | SEMI | IMPORTANTE | `gh pr view $PR -R $REPO --json title` |
| E1.07 | Descrição preenche o template: o que mudou, por quê, como testar, checklist de segurança | SEMI | BLOQUEANTE | `gh pr view $PR -R $REPO --json body` — seções vazias reprovam |
| E1.08 | Referencia a issue do quadro (`Closes #N` ou link) | AUTO | IMPORTANTE | Procurar `#\d+` ou URL de issue no `body` |
| E1.09 | Não está em draft e não tem conflito com a base | AUTO | BLOQUEANTE | `gh pr view $PR -R $REPO --json isDraft,mergeable,mergeStateStatus` |
| E1.10 | Branch atualizada com a base (sem estar muitos commits atrás) | AUTO | IMPORTANTE | `mergeStateStatus` = `BEHIND` reprova |
| E1.11 | Tamanho razoável: até ~400 linhas alteradas e um único assunto. Maior que isso → pedir divisão ou justificar | AUTO | IMPORTANTE | `gh pr view $PR -R $REPO --json additions,deletions,changedFiles` |
| E1.12 | PR faz **uma** coisa (não mistura refatoração, feature e formatação) | MANUAL | IMPORTANTE | Ler a lista de arquivos |

---

## Etapa 2 — Commits

Objetivo: histórico limpo, legível e com autoria correta.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E2.01 | Mensagens descritivas (nada de "fix", "wip", "asd", "update") | SEMI | IMPORTANTE | `gh pr view $PR -R $REPO --json commits --jq '.commits[].messageHeadline'` |
| E2.02 | Padrão de mensagem consistente (ex.: `tipo: descrição`) | AUTO | SUGESTÃO | Regex nos headlines |
| E2.03 | Autoria com o e-mail esperado do responsável | AUTO | IMPORTANTE | `--jq '.commits[].authors[].email'` |
| E2.04 | Nenhum commit de merge desnecessário poluindo o histórico | AUTO | SUGESTÃO | Commits com mais de um pai |
| E2.05 | Nenhum commit que adiciona e depois remove segredo/arquivo grande (fica no histórico!) | SEMI | BLOQUEANTE | Revisar o diff **de cada commit**, não só o final |

---

## Etapa 3 — CI e checagens automáticas

Objetivo: tudo o que a máquina consegue provar já está verde. Revisor **não** aprova com check vermelho ou pendente.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E3.01 | Todos os checks do GitHub passaram | AUTO | BLOQUEANTE | `gh pr checks $PR -R $REPO` |
| E3.02 | Rodar localmente na branch do PR: `npm ci` sem erro | AUTO | BLOQUEANTE | `gh pr checkout $PR -R $REPO` e `npm ci` |
| E3.03 | Lint sem erros | AUTO | BLOQUEANTE | `npm run lint` |
| E3.04 | Typecheck sem erros | AUTO | BLOQUEANTE | `npm run typecheck` |
| E3.05 | Testes passam | AUTO | BLOQUEANTE | `npm test` |
| E3.06 | Varredura de segredos limpa | AUTO | BLOQUEANTE | `npm run check:secrets` |
| E3.07 | (app) `npx expo-doctor` sem problemas novos | AUTO | IMPORTANTE | `npx expo-doctor` |
| E3.08 | (api) Migrations aplicam do zero no Supabase local | AUTO | BLOQUEANTE | `npx supabase db reset` |
| E3.09 | (api) Testes de banco/RLS passam | AUTO | BLOQUEANTE | `npx supabase test db` |
| E3.10 | Nenhum teste foi desativado, pulado (`.skip`, `.only`, `todo`) ou teve asserção enfraquecida para passar | AUTO | BLOQUEANTE | `git diff origin/<base>...HEAD` e procurar `\.skip\(|\.only\(|it\.todo` |
| E3.11 | Nenhuma regra de lint/TS desligada sem justificativa (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `any`) | AUTO | IMPORTANTE | Procurar esses termos nas linhas adicionadas |

---

## Etapa 4 — Segurança (o crivo mais rígido)

Objetivo: nada no PR expõe dados, credenciais ou abre brecha de acesso. Em sistema financeiro, dúvida aqui = não aprova.

### 4A — Segredos e arquivos sensíveis

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E4.01 | Nenhum `.env`, `.env.local`, chave, certificado, dump ou backup versionado | AUTO | BLOQUEANTE | `gh pr diff $PR -R $REPO --name-only` e procurar `\.env(?!\.example)|\.pem|\.key|\.sql\.gz|\.xlsx|backup` |
| E4.02 | `.env.example` só com **nomes** de variáveis, sem valores reais | AUTO | BLOQUEANTE | Ler o arquivo se alterado |
| E4.03 | Nenhuma `service_role`, JWT, token, senha ou URL de produção no diff | AUTO | BLOQUEANTE | Regex: `service_role|eyJ[A-Za-z0-9_-]{10,}|sk_live|password\s*=|postgres://` |
| E4.04 | Dados apenas fictícios em seeds, testes e fixtures (nada da planilha pessoal, nomes/CPF/contas reais) | SEMI | BLOQUEANTE | Ler `seed.sql`, `tests/`, fixtures |
| E4.05 | Nenhum dado sensível em `console.log`, logs ou mensagens de erro | SEMI | BLOQUEANTE | Procurar `console\.(log|debug)` nas linhas adicionadas |

### 4B — Banco e backend (mette-money-api)

> Desde 28/12/2026 valem as decisões D33 a D35 da especificação: dados só pelo backend com Drizzle, operações críticas em transação (no lugar de RPC) e nenhum `DELETE`. A base chega nos cards mette-money-api#73 e mette-money-api#74. PR anterior a eles não reprova por falta do que eles criam.
>
> Desde 29/12/2026 vale também D38: as regras ficam no código do backend, sem gatilhos, funções SQL nem RLS. Os gatilhos e as regras de RLS já existentes saem em um PR de base: até ele entrar, PR nenhum os retira por partes.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E4.10 | Nenhum gatilho, função SQL, RPC ou regra de RLS nova: a regra fica no código (D38) | AUTO | BLOQUEANTE | Procurar `create (or replace )?(function\|trigger\|policy)\|pgPolicy` nas linhas adicionadas |
| E4.11 | Acesso negado por padrão: rota e regra só chegam ao banco pelo repositório, que exige o contexto e filtra por companhia e ambiente (D38) | AUTO+MANUAL | BLOQUEANTE | Procurar uso do Drizzle ou de `tabelas.ts` fora do repositório |
| E4.12 | O backend valida vínculo ativo, status do usuário, da companhia e do ambiente, e dispositivo aprovado, em um lugar só (D36, D38) | MANUAL | BLOQUEANTE | Ler a conferência de acesso e quem a usa |
| E4.13 | `workspace_id` nunca é aceito do payload sem validação; identidade vem do login conferido pelo backend, que a informa ao banco dentro da transação | MANUAL | BLOQUEANTE | Ler as rotas e transações alteradas; `user_id` e `session_id` saem do mesmo token |
| E4.14 | SQL à mão só para permissões do `app_backend` e para retirar regras antigas (D38) | AUTO+MANUAL | BLOQUEANTE | Ler as migrations criadas com `--custom` |
| E4.15 | Nenhuma view com regra de acesso ou de negócio (D38) | AUTO | BLOQUEANTE | Procurar `create .*view` |
| E4.16 | Chaves estrangeiras compostas `(workspace_id, id)` em relações entre entidades do ambiente | MANUAL | IMPORTANTE | Ler `REFERENCES` |
| E4.17 | Teste de **acesso cruzado** para o que mudou: usuário do ambiente A não lê/escreve no ambiente B; sessão sem dispositivo aprovado não lê nada | SEMI | BLOQUEANTE | Existe teste novo em `tests/integracao/` cobrindo isso? |
| E4.18 | Erros retornam 401/403/409/422 estruturados, sem stack, SQL ou detalhe interno | MANUAL | IMPORTANTE | Ler tratamento de erro |
| E4.19 | Backend conecta só como `app_backend`: não é dono das tabelas e tem `GRANT` mínimo, sem `DELETE`. `anon` e `authenticated` seguem sem acesso às tabelas (D33) | AUTO+MANUAL | BLOQUEANTE | Procurar `bypassrls`, `owner to`, `grant .* to (anon\|authenticated)` e a conexão usada no código |
| E4.40 | Nenhum `DELETE` ou `TRUNCATE` em tabela do projeto: nem no código, nem em permissão, nem por `on delete cascade`. (D35) | AUTO | BLOQUEANTE | Procurar `\.delete\(\|delete from\|truncate\|grant .*delete\|on delete cascade` nas linhas adicionadas |
| E4.41 | Tabela nova tem `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` e `deleted_by`; o autor vem do login, nunca do payload. Exceção: `audit_logs` e `security_events`, só inclusão (D35) | AUTO+MANUAL | BLOQUEANTE | Ler a tabela em TypeScript e a migration |
| E4.42 | Alterações gravadas em `audit_logs` pelo repositório, na mesma transação, com antes e depois filtrados e sem segredo; o `app_backend` não altera nem exclui essa tabela (D35, D38) | MANUAL | BLOQUEANTE | A gravação passa pelo repositório? Algum campo sensível passa pelo filtro? |
| E4.43 | Toda gravação roda em transação do Drizzle, com autor vindo do login; a identidade de uma chamada não pode sobrar para a próxima (D33, D38) | MANUAL | BLOQUEANTE | Procurar gravação fora da transação e `sql.raw` com dado do usuário |
| E4.44 | Tabela em TypeScript e migration mudam juntas; SQL escrito à mão só para o que o Drizzle Kit não gera (D34) | SEMI | IMPORTANTE | Comparar `--name-only` e o teste que compara tabelas e banco |

### 4C — Frontend (mette-money-app)

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E4.20 | Nenhuma chave privilegiada no cliente: só a chave publicável | AUTO | BLOQUEANTE | Procurar `service_role` e variáveis `EXPO_PUBLIC_*` novas |
| E4.21 | Toda resposta da API passa por schema Zod antes de chegar à tela; formato inesperado vira estado de erro | SEMI | BLOQUEANTE | Toda chamada nova tem `.parse`/`.safeParse` |
| E4.22 | Nenhum token ou dado em URL, query string ou `localStorage` sem necessidade | MANUAL | BLOQUEANTE | Ler navegação e armazenamento |
| E4.23 | Nenhum `dangerouslySetInnerHTML`, `eval` ou HTML montado com dado do usuário | AUTO | BLOQUEANTE | Regex no diff |
| E4.24 | App não acessa tabelas nem funções do banco: `supabase-js` só para o login, dados sempre pelo backend. Nenhuma senha do banco no app (D33) | SEMI | BLOQUEANTE | Procurar `\.from\(['"]\|\.rpc\(\|DATABASE_URL` em `src/` |

### 4D — Dependências

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E4.30 | Dependência nova é justificada na descrição (por que, alternativa considerada) | MANUAL | IMPORTANTE | Diff do `package.json` |
| E4.31 | Pacote é mantido, popular e com licença compatível | MANUAL | IMPORTANTE | `npm view <pacote> license time.modified` |
| E4.32 | (app) Pacotes Expo/RN instalados com `npx expo install` (versão compatível com o SDK) | AUTO | IMPORTANTE | `npx expo install --check` |
| E4.33 | Sem vulnerabilidade alta/crítica nova | AUTO | BLOQUEANTE | `npm audit --audit-level=high` |
| E4.34 | `package-lock.json` alterado junto com `package.json` (e só quando ele muda) | AUTO | IMPORTANTE | Comparar `--name-only` |

---

## Etapa 5 — Regras financeiras e de domínio

Objetivo: o dinheiro está certo. Erro aqui é o mais caro do sistema.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E5.01 | Valores monetários em **inteiros de centavos**; nunca `float`, `number` com casas decimais, `real`/`double precision` | AUTO+MANUAL | BLOQUEANTE | Procurar `parseFloat|toFixed|real|double precision|float` no diff |
| E5.02 | Cotações e câmbio com decimal exato (`numeric` com precisão definida), arredondamento explícito e documentado | MANUAL | BLOQUEANTE | Ler cálculos |
| E5.03 | Operações críticas (compra, parcelas, pagamento de fatura, transferência, liquidação, estorno, conciliação) só em transação do Drizzle no backend (D34; antes era RPC) | MANUAL | BLOQUEANTE | Ler a operação no backend; nenhuma RPC nova para isso e nenhum acesso direto do app |
| E5.04 | Operação mutável usa *idempotency key* (única por ambiente/operação, com hash do payload) | MANUAL | BLOQUEANTE | Ler a operação no backend |
| E5.05 | Atualização exige `expected_version`; conflito retorna 409, nunca *last-write-wins* silencioso | MANUAL | BLOQUEANTE | Ler a operação no backend e o tratamento no app |
| E5.06 | Lock transacional nos registros financeiros afetados; falha = rollback integral | MANUAL | BLOQUEANTE | `.for('update')` do Drizzle ou `FOR UPDATE`, transação única |
| E5.07 | **Teste de invariantes** incluído: saldos fecham, partidas somam zero, parcelas somam o total, nada é criado/perdido em falha | SEMI | BLOQUEANTE | Teste novo cobre o caminho alterado |
| E5.08 | Casos de borda testados: centavo que sobra na divisão de parcelas, valor zero, negativo, virada de mês/ano, fuso horário | SEMI | IMPORTANTE | Ler os testes |
| E5.09 | Impacto em **backup/restauração XLSX** avaliado: entidade/coluna nova entra na exportação e na restauração? | MANUAL | BLOQUEANTE | Descrição do PR responde isso |
| E5.10 | Nenhuma decisão D01-D38 alterada silenciosamente. Se alterou, há registro da divergência e aprovação | MANUAL | BLOQUEANTE | Comparar com `docs/METTE_MONEY_PROJECT_SPEC.mdx` |
| E5.11 | O PR respeita a **etapa atual** do roadmap (não adianta trabalho de etapa futura) | MANUAL | IMPORTANTE | `docs/PLANO_DE_EXECUCAO.md` |
| E5.12 | **Teste de concorrência** na operação crítica: duas chamadas ao mesmo tempo no mesmo registro não duplicam nem corrompem o saldo (D34) | SEMI | BLOQUEANTE | Teste com duas conexões simultâneas em `tests/integracao/` |

---

## Etapa 6 — Qualidade do código

Objetivo: o código será fácil de entender e mudar daqui a seis meses.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E6.01 | Faz o que a descrição diz — nem menos, nem mais | MANUAL | BLOQUEANTE | Ler o diff inteiro com a descrição ao lado |
| E6.02 | Nomes claros e consistentes com o domínio (mesmos termos da especificação) | MANUAL | IMPORTANTE | — |
| E6.03 | Funções pequenas, uma responsabilidade; sem duplicação de lógica já existente | MANUAL | IMPORTANTE | Procurar função parecida no projeto |
| E6.04 | Tratamento de erro em todo caminho que pode falhar (rede, validação, banco); nada de `catch` vazio | AUTO+MANUAL | IMPORTANTE | Regex `catch\s*\([^)]*\)\s*\{\s*\}` |
| E6.05 | Sem código morto, comentado ou `TODO` sem issue | AUTO | SUGESTÃO | Regex `TODO|FIXME|XXX` |
| E6.06 | Tipos fortes: sem `any`, sem `as` forçado escondendo erro | AUTO | IMPORTANTE | Regex `: any|as any|as unknown as` |
| E6.07 | (app) Rotas só em `src/app/`; lógica fora de `src/app/` | AUTO | IMPORTANTE | Arquivos não-tela dentro de `src/app/` |
| E6.08 | (app) Estado de servidor em TanStack Query; estado local em Zustand; sem `fetch` solto em componente | MANUAL | IMPORTANTE | — |
| E6.09 | (app) Telas tratam carregando / vazio / erro / sucesso | MANUAL | IMPORTANTE | — |
| E6.10 | Performance: sem consulta em loop (N+1), sem `select *` desnecessário, índices para filtros novos | MANUAL | IMPORTANTE | Ler queries e migrations |
| E6.11 | (api) Migration nova é **nova**: nunca editar migration já mergeada | AUTO | BLOQUEANTE | Diff modifica arquivo existente em `supabase/migrations/`? |
| E6.12 | (api) Migration é reversível ou o PR explica como desfazer | MANUAL | IMPORTANTE | — |

---

## Etapa 7 — Testes

Objetivo: o que mudou está provado por teste, não por confiança.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E7.01 | Todo comportamento novo ou corrigido tem teste | SEMI | BLOQUEANTE | Arquivos de código alterados × arquivos de teste alterados |
| E7.02 | Correção de bug vem com teste que **falhava antes** do conserto | MANUAL | IMPORTANTE | Rodar o teste novo na base |
| E7.03 | Testes verificam resultado (asserções reais), não só "não quebrou" | MANUAL | IMPORTANTE | — |
| E7.04 | Testes independentes da ordem e sem depender de data/hora atual sem controle | MANUAL | IMPORTANTE | — |
| E7.05 | Critérios de aceite da etapa (T01–T32) afetados foram cobertos | MANUAL | BLOQUEANTE | Comparar com a seção 12 da especificação |

---

## Etapa 8 — Teste manual (rodar o PR)

Objetivo: ver funcionando com os próprios olhos.

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E8.01 | Seguir o "como testar" da descrição, passo a passo | MANUAL | BLOQUEANTE | `gh pr checkout $PR -R $REPO`, `npm run web` |
| E8.02 | Testar no tamanho celular e no desktop | MANUAL | IMPORTANTE | DevTools do navegador |
| E8.03 | Testar o caminho triste: campo inválido, rede caída, sem permissão | MANUAL | IMPORTANTE | — |
| E8.04 | Console do navegador sem erros/avisos novos | MANUAL | IMPORTANTE | DevTools → Console |
| E8.05 | Acessibilidade básica: rótulos em botões/campos, contraste, navegação por teclado | MANUAL | SUGESTÃO | — |
| E8.06 | Textos em português correto, valores em `R$` no formato brasileiro | MANUAL | SUGESTÃO | — |

---

## Etapa 9 — Documentação

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E9.01 | Mudança de comportamento registrada em arquivo próprio em `docs/changelog/`, sem editar `docs/CHANGELOG.md` (só a preparação da release edita) | AUTO | IMPORTANTE | Há arquivo de `docs/changelog/` no `--name-only`? |
| E9.02 | `docs/PLANO_DE_EXECUCAO.md` atualizado ao concluir etapa | AUTO | IMPORTANTE | Idem |
| E9.03 | README/AGENTS.md atualizados se mudou comando, variável ou fluxo | MANUAL | IMPORTANTE | — |
| E9.04 | Nova variável de ambiente está no `.env.example` (só o nome) | AUTO | BLOQUEANTE | Novas `process.env.X` / `EXPO_PUBLIC_X` × `.env.example` |
| E9.05 | Decisões não óbvias explicadas em comentário curto ou na descrição | MANUAL | SUGESTÃO | — |

---

## Etapa 10 — Veredito e comunicação

Objetivo: deixar um retorno claro, educado e acionável.

### Regra de decisão

| Situação | Veredito |
|---|---|
| Algum `BLOQUEANTE` reprovado | **Request changes** |
| Só `IMPORTANTE` reprovados, sem justificativa | **Request changes** |
| Só `IMPORTANTE` com justificativa aceita e/ou `SUGESTÃO` | **Approve** com comentários |
| Tudo aprovado | **Approve** |

O revisor **não faz merge** por conta própria fora do fluxo combinado, e nunca aprova o próprio PR.

### Modelo de comentário de revisão

```markdown
## Revisão — PR #<n>

**Veredito:** Aprovado | Mudanças solicitadas

### Bloqueantes
- [E4.10] `supabase/migrations/2026..._cartoes.sql:12` - gatilho novo em `cards`: a regra deve ficar no código (D38).
  Sugestão: adicionar `alter table cards enable row level security;` e política por workspace.

### Importantes
- [E1.11] PR com 900 linhas e dois assuntos. Sugiro separar a refatoração do formulário.

### Sugestões
- [E6.05] `src/features/cartoes/lista.tsx:40` — `TODO` sem issue.

### O que ficou bom
- Teste de invariantes de parcelas cobre o centavo residual. 👏

### Verificado
- CI verde, lint/typecheck/test locais OK, `check:secrets` limpo, testado no celular e desktop.
```

Regras do comentário:

- Cada apontamento cita **ID + arquivo:linha + motivo + sugestão**.
- Criticar o código, nunca a pessoa. Perguntar quando houver dúvida ("isso trata o caso X?").
- Reconhecer o que está bom.
- Comentários de linha no PR para itens pontuais; o resumo acima vai no corpo da revisão.

```powershell
gh pr review $PR -R $REPO --request-changes --body-file revisao.md
gh pr review $PR -R $REPO --approve --body-file revisao.md
```

---

## Etapa 11 — Depois do merge

| ID | Verificação | Tipo | Severidade | Como verificar |
|---|---|---|---|---|
| E11.01 | Branch do PR apagada no remoto | AUTO | SUGESTÃO | `gh pr view $PR -R $REPO --json headRefName` e conferir se ainda existe |
| E11.02 | Hotfix na `main` → PR `main → homolog` aberto para sincronizar | AUTO | BLOQUEANTE | `gh pr list -R $REPO --base homolog --head main` |
| E11.03 | Issue do quadro fechada/movida | AUTO | IMPORTANTE | `gh issue view <n> -R $REPO` |
| E11.04 | Tag de etapa/versão criada **só após merge na `main`** | MANUAL | IMPORTANTE | `git tag` |

---

## Notas para a automação futura

Para transformar este roteiro em script:

1. **Fonte de dados:** quase tudo de `AUTO` sai de três comandos: `gh pr view --json ...`, `gh pr diff` (com `--name-only` para a lista de arquivos) e `gh pr checks`. Os comandos `npm` exigem `gh pr checkout` antes.
2. **Analisar só linhas adicionadas** do diff (que começam com `+`) nas buscas por regex, para não acusar código antigo.
3. **Saída:** um relatório com `ID | status (OK / FALHOU / REVISAR) | evidência`. Itens `SEMI` e `MANUAL` saem como `REVISAR` com a pergunta, para o humano responder.
4. **Veredito automático** só recomenda; quem aprova é o revisor humano.
5. **Etapas por repositório:** itens marcados `(app)` ou `(api)` só rodam no repo correspondente.
6. **Ordem sugerida de implementação:** Etapas 1 e 3 (metadados + CI) → 4A e 4B (segredos + acesso) → 5.01 e 6.11 (centavos + migrations) → resto.
