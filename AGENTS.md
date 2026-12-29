# Mette Money API - instruções para agentes

Este repositório contém o backend Node com Drizzle, o banco de dados (Supabase/PostgreSQL) e as regras de acesso (RLS) do Mette Money.
A especificação e o roadmap ficam no repositório do frontend: `fernandomette/mette-money-app` (`docs/METTE_MONEY_PROJECT_SPEC.mdx` e `docs/METTE_MONEY_IMPLEMENTATION_ROADMAP.mdx`). Leia-os antes de implementar e preserve as decisões D01-D37.

## Regras do projeto

- Execute **uma etapa do roadmap por vez**. Não avance sem cumprir o critério de aceite/gate da etapa atual.
- Fase atual: **somente local**. Não executar `supabase link`, `db push`, deploy, nem conectar Netlify, DNS ou SMTP externo.
- Somente dados fictícios. Nunca credenciais, tokens ou dados financeiros reais no repositório, em seeds, logs ou testes.
- Dinheiro em inteiros de unidades mínimas (centavos); nunca ponto flutuante. Cotações com decimal exato.
- Operações financeiras críticas são transações do Drizzle no backend (ver "Acesso a dados").
- RLS default deny em toda tabela; testar acesso cruzado entre ambientes.
- A secret key do Supabase e a senha do banco são usadas somente no backend; nunca expostas ao frontend nem em `EXPO_PUBLIC_*`. A secret key ignora o RLS: não a use para ler ou gravar tabelas.
- Não executar comandos destrutivos (`supabase db reset`, `git push --force`, etc.) sem aprovação.
- Não declarar testes aprovados sem executá-los. Ao concluir uma tarefa: registrar a mudança em `docs/changelog/`.
- Conflito com a especificação: registrar divergência e pedir decisão antes de alterar regra financeira aprovada.

## Acesso a dados (D33 a D35)

Regras aprovadas em 28/12/2026, válidas para todo card novo. A base são os cards #73 (backend, Drizzle e `app_backend`), #74 (exclusão lógica, autoria e auditoria) e #5 (RLS entre ambientes), os três feitos. Ordem da Etapa 02: #73, #74, #5, #79 (companhias), #6, #8, #9, #10.

**Caminho único (D33):** app -> backend Node (`netlify/functions`) -> Drizzle ORM -> PostgreSQL.

- O backend confere o login, valida a entrada com Zod e só então abre a transação. Dentro dela, informa ao banco quem está agindo e o `request_id` da chamada.
- A conexão usa `app_backend`: não é dono das tabelas, não ignora RLS e tem só as permissões necessárias. Nunca conectar o backend como `postgres` ou outro papel que ignore RLS.
- Regras de RLS são escritas para o `app_backend`. `anon` e `authenticated` continuam sem acesso às tabelas.
- Usuário e sessão saem do login conferido, nunca do que o cliente enviou. O ambiente pedido só vale depois de conferido o vínculo ativo com ele.
- Rota nova é um arquivo em `netlify/functions`, feito com `rota` (`src/http/rota.ts`), `identificar` (`src/autenticacao.ts`), `validar` (`src/http/erros.ts`) e `comoUsuario` (`src/banco/como-usuario.ts`). `comoUsuario` é o único caminho até o banco: não abrir conexão nem transação fora dele.
- Cada card libera ao `app_backend`, em migration própria, só as permissões que usar, e atualiza as listas de `supabase/tests/app_backend.test.sql`.
- O backend não entra nos schemas `private` e `auth`. As regras de RLS podem usar `auth.uid()`; consulta do backend não pode.

**Tabelas e migrations (D34):**

- Tabela nova ou alterada: mudar `src/banco/tabelas.ts`, gerar o SQL com `npm run db:generate -- --name <nome>`, revisar linha a linha e aplicar com `npm run db:migrate`. Regra de RLS também fica em `tabelas.ts` (`pgPolicy`).
- Gatilhos, permissões, funções e chave conferida só no fim da transação: migration vazia criada pelo Drizzle Kit (`npm run db:generate -- --custom --name <nome>`), com SQL escrito à mão.
- Não editar `supabase/migrations/meta`: é a foto das tabelas que o Drizzle Kit usa para gerar só a diferença.
- Os testes comparam `tabelas.ts` com as migrations (`npm test`) e com o banco (`npm run test:integracao`).
- Migration já aplicada não muda, inclusive as dos cards #2, #3 e #4.
- Drizzle ORM na versão estável 0.45.x. Drizzle Kit só em `devDependencies`: ele traz 4 alertas moderados no `npm audit`.
- Não criar RPC para operação financeira. A função `private.aceitar_convite` é substituída no card #6, mantendo os testes atuais.

**Operação financeira crítica (D34), sempre com os cinco itens:**

1. uma transação do Drizzle, com rollback integral em falha;
2. trava dos registros envolvidos;
3. idempotência: chave + hash do conteúdo;
4. conferência de `expected_version`, com 409 em conflito;
5. teste de concorrência.

Restrições, RLS e gatilhos continuam no banco como última defesa.

**Exclusão, autoria e auditoria (D35):**

- Nunca usar `DELETE` em tabela do projeto. Apagar é preencher `deleted_at` e `deleted_by`; `status = 'inativo'` é pausar.
- Tabela nova: em `tabelas.ts`, espalhe `...controle` nas colunas e `...chavesDosAutores('nome', t)` nas restrições. Na migration à mão, crie os quatro gatilhos:

  ```sql
  create trigger set_updated_at before update on public.tabela
    for each row execute function private.set_updated_at();
  create trigger registrar_autoria before insert or update on public.tabela
    for each row execute function private.registrar_autoria();
  -- Chave primária e, depois, as colunas cujo valor pode ser gravado. Nunca segredo nem dado pessoal.
  create trigger auditar after insert or update on public.tabela
    for each row execute function private.auditar('id', 'workspace_id,status');
  create trigger sem_exclusao before delete or truncate on public.tabela
    for each statement execute function private.recusar_exclusao();
  ```

  Quem confere é `supabase/tests/exclusao_e_auditoria.test.sql`, pelo catálogo do banco.
- Coluna nova só entra na auditoria se for posta na lista do gatilho `auditar`: decida em cada migration.
- O autor vem de `auth.uid()`, no gatilho. O backend não envia `created_by`, `updated_by` nem `deleted_by`, e não recebe permissão nessas colunas. Sem usuário na transação, o autor fica vazio.
- Nenhuma chave estrangeira com `cascade` ou `set null`.
- O `tx.insert(tabela)` do Drizzle cita todas as colunas, inclusive as que o backend não pode gravar, e o banco recusa (42501). Para inserir, use ``tx.execute(sql`insert into ... (colunas liberadas) ...`)``, como em `tests/integracao/companhias.test.ts`.
- Regra de RLS de leitura usa `naoApagada` (`deleted_at is null or deleted_at = now()`), nunca só `deleted_at is null`: assim o PostgreSQL recusa (42501) o próprio `UPDATE` que preenche `deleted_at`. Efeito: a transação que apagou ainda enxerga a linha até terminar; as outras, não.
- Regra de RLS de alteração exige `deleted_at is null`: o backend apaga, mas não restaura.
- Consulta comum não devolve linha com `deleted_at` preenchido. Índice único considera só as linhas não apagadas, quando fizer sentido.
- `audit_logs` e `security_events` só recebem inclusões (sem `updated_at` nem `deleted_at`) e nunca guardam segredo.
- Movimento conciliado é estornado. Sair da conta encerra a linha de `device_sessions` (`revoked_at`), e linha encerrada não reabre.

**Companhias e papéis (D36, card #79):**

- Pessoa -> várias companhias (`companies`) -> vários ambientes (`workspaces.company_id`). O papel fica só em `company_members.role`: `administrador` ou `membro`. Não existe mais proprietário nem papel no ambiente.
- Administrador alcança todos os ambientes da companhia, sem linha em `workspace_members`. Membro alcança só os ambientes em que tem linha ativa ali e enquanto for membro ativo da companhia.
- `workspaces.owner_id` e `workspace_members.role` ficaram só como histórico: não leia nem grave. Quem criou o ambiente está em `created_by`.
- Administrador ativa e desativa só o ambiente que criou. `inativado_por` e `inativado_pelo_master` são preenchidos pelo gatilho `situacao_do_ambiente`; reativar o que o Master desativou é recusado com `ambiente_inativado_pelo_master` (42501).
- Master não aparece em nenhuma função de acesso: ser Master não libera dado de ninguém. O gatilho `conferir_entrada_do_master` recusa (`master_sem_convite`, 42501) que ele se coloque em companhia alheia, com qualquer papel, sem convite de um administrador dela.
- Regra de tabela de companhia usa `companhiaLiberada(t.companyId)` ou `companhiaAdministrada(t.companyId)`. Em tabela do ambiente, só `ambienteLiberado` e `ambienteAdministrado`: liberar pela companhia mostraria os dados de um ambiente inativo.

**Acesso ao ambiente (cards #5 e #79):**

- Quem decide é um lugar só: `private.ambientes_liberados()`, que devolve os ambientes que a pessoa pode usar agora. Exige, ao mesmo tempo, perfil ativo, vínculo ativo com a companhia, companhia ativa, ambiente ativo, nenhum deles apagado, e sessão aprovada (`private.sessao_aprovada()`: linha aberta e dentro da validade em `device_sessions`, do mesmo usuário e sessão do token, com dispositivo verificado e não revogado). Não repita essas condições em outra regra.
- Em `tabelas.ts`, use `ambienteLiberado(t.workspaceId)` e, para o que só o administrador da companhia faz, `ambienteAdministrado(t.workspaceId)`. O formato `= any (array(select ...))` faz a função rodar uma vez por consulta e usa o índice; não troque por `in (select ...)`.
- Sem sessão aprovada, a pessoa só lê o próprio perfil. `comoUsuario` usa essa leitura para recusar conta inativa em toda chamada (403 `conta_inativa`); o app deve encerrar a sessão ao receber esse código.
- O RLS é a segunda barreira: a rota confere o papel e o acesso antes e filtra por `workspace_id`.

**Tabela nova do ambiente** (receita; quem confere é `supabase/tests/padrao_das_tabelas_do_ambiente.test.sql`):

```ts
workspaceId: uuid('workspace_id').notNull(),
// ...nas restrições da tabela:
foreignKey({ name: 'tabela_workspace_id_fkey', columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete('restrict'),
unique('tabela_workspace_id_id_key').on(t.workspaceId, t.id),
// Relação com outra tabela do ambiente: sempre leva o ambiente junto.
foreignKey({
  name: 'tabela_conta_fkey',
  columns: [t.workspaceId, t.contaId],
  foreignColumns: [contas.workspaceId, contas.id],
}).onDelete('restrict'),
pgPolicy('backend_le_tabela', { for: 'select', to: appBackend, using: sql`${ambienteLiberado(t.workspaceId)} and ${naoApagada}` }),
pgPolicy('backend_cria_tabela', { for: 'insert', to: appBackend, withCheck: ambienteLiberado(t.workspaceId) }),
pgPolicy('backend_altera_tabela', {
  for: 'update',
  to: appBackend,
  using: sql`${ambienteLiberado(t.workspaceId)} and deleted_at is null`,
  withCheck: ambienteLiberado(t.workspaceId),
}),
```

- Pessoa citada em tabela do ambiente (ex.: titular) aponta para `workspace_members (workspace_id, user_id)`, não para `profiles`. Administrador não precisa dessa linha para acessar; se for citado, precisa ter uma.
- `workspace_id` entra na lista do gatilho `auditar`, para a auditoria poder ser separada por ambiente. O backend não recebe permissão de alterar `workspace_id`.
- Além disso, o teste do card prova com dados que outro ambiente não lê, não cria e não altera.

**Outros caminhos até os dados:** objeto novo em `public` já nasce sem acesso para `anon`, `authenticated` e `service_role`, e função nova não é executável por ninguém além do dono: dê `grant` a quem precisar. View só com `security_invoker = true`; view materializada não é aceita, porque não tem RLS. Storage e Realtime estão fechados: sem pasta pública, sem regra e sem tabela transmitida (`superficies_fechadas.test.sql`).

## Compatibilidade com o frontend

O frontend (`mette-money-app`) é publicado separadamente e valida as respostas com Zod.

- **Nunca** remover ou renomear rota, parâmetro ou campo de resposta que o frontend usa, nem tabela ou coluna de que essas respostas dependem.
- Mudanças são aditivas: novos campos e novas rotas podem ser criados a qualquer momento.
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
npm run db:migrate          # aplica as migrations novas no banco local
npm run db:backend          # sorteia a senha local do app_backend e grava no .env
npm run dev                 # backend em http://127.0.0.1:8888
npm run db:generate -- --name <nome>            # migration com a diferença das tabelas
npm run db:generate -- --custom --name <nome>   # migration vazia, para SQL à mão
npm run typecheck           # tipos (TypeScript)
npm run db:test             # testes do banco (pgTAP)
npm test                    # testes unitários (Vitest, sem banco)
npm run test:integracao     # testes de integração (Vitest + Supabase local ligado)
npm run check:secrets
```

Não usar `supabase migration new`: a migration criada por ele fica fora do controle do Drizzle Kit (D34).
