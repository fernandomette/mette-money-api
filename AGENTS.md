# Mette Money API - instruções para agentes

Este repositório contém o backend Node com Drizzle, o banco de dados (Supabase/PostgreSQL) e as regras de acesso do Mette Money.
A especificação e o roadmap ficam no repositório do frontend: `fernandomette/mette-money-app` (`docs/METTE_MONEY_PROJECT_SPEC.mdx` e `docs/METTE_MONEY_IMPLEMENTATION_ROADMAP.mdx`). Leia-os antes de implementar e preserve as decisões D01-D38. O jeito de trabalhar e as regras do responsável estão no `CLAUDE.md`.

## Regras do projeto

- Execute **uma etapa do roadmap por vez**. Não avance sem cumprir o critério de aceite/gate da etapa atual.
- Fase atual: **somente local**. Não executar `supabase link`, `db push`, deploy, nem conectar Netlify, DNS ou SMTP externo.
- Somente dados fictícios. Nunca credenciais, tokens ou dados financeiros reais no repositório, em seeds, logs ou testes.
- Dinheiro em inteiros de unidades mínimas (centavos); nunca ponto flutuante. Cotações com decimal exato.
- Operações financeiras críticas são transações do Drizzle no backend (ver "Acesso a dados").
- Regra de negócio, permissão, autoria e auditoria ficam no código do backend, não no banco (D38). Testar acesso cruzado entre companhias e entre ambientes.
- A secret key do Supabase e a senha do banco são usadas somente no backend; nunca expostas ao frontend nem em `EXPO_PUBLIC_*`. Não use a secret key para ler ou gravar tabelas.
- Não executar comandos destrutivos (`supabase db reset`, `git push --force`, etc.) sem aprovação.
- Não declarar testes aprovados sem executá-los. Ao concluir uma tarefa: registrar a mudança em `docs/changelog/`.
- Conflito com a especificação: registrar divergência e pedir decisão antes de alterar regra financeira aprovada.

## Acesso a dados (D33, D34, D35 e D38)

**D38, aprovada em 29/12/2026: as regras ficam no código, não no banco.** Ela substitui os trechos de D33 a D35 que usavam RLS, gatilhos e funções SQL. Eles saíram do banco no PR de base.

**Caminho único (D33):** app -> backend Node (`netlify/functions`) -> Drizzle ORM -> PostgreSQL.

```text
rota            confere o login e valida a entrada com Zod
  -> regra      decide se a pessoa pode e o que fazer
    -> repositório   único lugar que usa o Drizzle: filtra companhia e ambiente,
                     esconde o apagado, preenche autor e datas, grava a auditoria
```

- Usuário e sessão saem do login conferido, nunca do que o cliente enviou. Companhia e ambiente pedidos só valem depois de conferido o vínculo ativo.
- Toda chamada confere, antes de ler ou gravar: perfil, companhia, vínculo e ambiente ativos e não apagados, e sessão aprovada em aparelho registrado. Essa conferência existe em um lugar só: `src/database/access.ts`.
- Rota nova é um arquivo em `netlify/functions`, feito com `route` (`src/http/route.ts`), `identify` (`src/authentication.ts`) e `validate` (`src/http/errors.ts`).
- Rota e regra (`src/rules`) não importam o Drizzle nem as tabelas: só `src/database/repository.ts`. Quem recusa o contrário é `tests/architecture.test.ts`.
- O repositório exige o contexto (usuário, companhia, ambiente e `request_id`) e aplica o filtro sozinho. Sem RLS, uma consulta sem filtro mostraria dados de outra família: não existe atalho para consultar sem contexto.
- `anon` e `authenticated` continuam sem permissão nas tabelas. O backend conecta como `app_backend`, com as permissões mínimas e sem `DELETE`.

**Como usar o repositório:**

```ts
// Dentro de um ambiente: confere o acesso e alcança só as linhas dele.
await inWorkspace(identity, workspaceId, async (repository) => {
  repository.requireRole('company_admin');
  const members = await repository.read('workspaceMembers', ['userId', 'status']);
  await repository.update('workspaceMembers', { status: 'inactive' }, { userId });
});

// Dentro de uma companhia, só para administrador: a companhia, os vínculos e a lista de ambientes.
await inCompany(identity, companyId, (repository) => createWorkspace(repository, { name }));

// Fora dos dois: alcança só o que é da própria pessoa.
await asUser(identity, (repository) => repository.read('profiles', ['name']));
```

- `read`, `create`, `update` e `delete` já filtram, escondem o apagado, preenchem autor e datas e gravam a auditoria. Falta alguma consulta (ordem, faixa de datas, soma)? Acrescente o método no repositório, com o mesmo filtro; não devolva a transação para quem chama.
- Sem aparelho aprovado, a pessoa lê o que é dela e não grava. `writeWithoutDevice` existe só para o que vem antes da aprovação, como aceitar convite, e para sair da conta.
- `create` não aceita `workspaceId` nem `companyId`: os dois vêm do que está aberto.
- Ambiente ou companhia de outra pessoa responde 404, igual a um que não existe. Conta inativa responde 403 `inactive_account`, e o app encerra a sessão.
- Tabela nova só compila com uma entrada em `src/database/table-rules.ts`: chave, colunas auditáveis e de quem é a linha (`workspace`, `company` ou `person`). O card também libera ao `app_backend`, em migration própria, só as permissões que usar, e atualiza as listas de `supabase/tests/app_backend.test.sql`.

**O que fica no banco (D34 e D38):**

| No banco | No código |
|---|---|
| Tabelas, colunas e tipos | Permissões e papéis |
| Chaves primárias, estrangeiras e compostas | Filtro por companhia e ambiente |
| Índices e únicos | `created_*`, `updated_*`, `deleted_*` |
| `not null`, valor padrão e `check` simples | Auditoria |
| Usuário `app_backend` e suas permissões | Convites, aparelhos, sessões e situação do ambiente |

- **Não criar:** gatilho, função SQL, RPC, `pgPolicy`/RLS, view. `supabase/tests/structure_only.test.sql` recusa.
- Tabela nova ou alterada: mudar `src/database/tables.ts`, gerar o SQL com `npm run db:generate -- --name <nome>`, revisar linha a linha e aplicar com `npm run db:migrate`.
- SQL à mão (`npm run db:generate -- --custom --name <nome>`) só para o que o Drizzle Kit não gera: permissões do `app_backend`.
- Não editar `supabase/migrations/meta`: é a foto das tabelas que o Drizzle Kit usa para gerar só a diferença. Migration já aplicada não muda.
- Drizzle ORM na versão estável 0.45.x. Drizzle Kit só em `devDependencies`: ele traz 4 alertas moderados no `npm audit`.

**Perfis e permissões.** São três, e estes são os nomes a usar em conversa, tela e documento. Nunca escreva só "Master" ou só "administrador".

| | Super Admin Master | Administrador da companhia | Membro |
|---|---|---|---|
| No banco | `user_privileges.is_master` | `company_members.role = 'company_admin'` | `company_members.role = 'member'` |
| Onde vale | Sistema inteiro | Só na companhia dele | Só nos ambientes liberados |
| Vê dados financeiros | Não | Sim, de todos os ambientes da companhia | Sim, dos ambientes liberados |
| Convida | Para criar uma companhia nova | Administradores e membros da companhia dele | Não |
| Ativa e desativa pessoas | No sistema inteiro | Só o acesso à companhia dele, nunca o próprio | Não |
| Muda o tipo (administrador ou membro) | Torna um usuário existente administrador e retira administradores, mas não se coloca em companhia alheia | Sim, na companhia dele, menos o próprio | Não |
| Define os ambientes de cada membro | Não | Sim | Não |
| Cria ambiente | Não | Sim | Não |
| Ativa e desativa ambiente | Qualquer um | Só os que ele criou; o que o Super Admin Master desativou só volta por ele | Não |
| Cria companhia ou muda o nome dela | Convida para criar, dá e muda o nome | Só cria com convite do Super Admin Master | Não |

- A mesma pessoa pode ter papéis diferentes em companhias diferentes. Nas companhias de que participa, o Super Admin Master segue o papel que tem nelas.
- A ideia é haver um Super Admin Master só, mas o sistema aceita mais de um. A marca só muda direto no banco.
- Convite é só para quem ainda não está na lista de usuários da companhia. Quem já está é habilitado, desativado ou muda de tipo no cadastro, sem convite.
- "Retirar" e "desativar" são a mesma ação: a pessoa continua na lista, inativa, até um administrador da companhia habilitá-la.
- Administrador da companhia que vira membro fica só com os ambientes marcados na hora da troca.
- Membro pode ficar sem nenhum ambiente.

**Companhias e papéis (D36, card #79):**

- Pessoa -> várias companhias (`companies`) -> vários ambientes (`workspaces.company_id`). O papel fica só em `company_members.role`: `company_admin` ou `member`. Não existe mais proprietário nem papel no ambiente.
- Administrador alcança todos os ambientes ativos da companhia, sem linha em `workspace_members`. Membro alcança só os que têm linha ativa dele ali, e enquanto for membro ativo da companhia.
- Quem criou o ambiente está em `workspaces.created_by`.
- Ambiente é ativado e desativado por `changeWorkspaceStatus` (`src/rules/workspaces.ts`): só por quem o criou, e nunca o que outra pessoa desativou. O painel do Super Admin Master, quando existir, grava sempre o id dele em `deactivated_by`, mesmo se o ambiente já estava inativo.
- Ser Super Admin Master não libera dado de ninguém. Regra que cria ou reativa vínculo com companhia não pode deixar que ele se coloque na de outra pessoa.
- Convite só vale enquanto quem convidou for administrador ativo da companhia, para qualquer papel e qualquer convidado. O convite para criar companhia, enquanto quem convidou for Super Admin Master.
- Tabela com `workspace_id` nunca declara `company` nas regras: aberta pela companhia, mostraria os dados de um ambiente inativo. `tests/architecture.test.ts` recusa.

**Convite e cadastro (card #6):**

- Dois convites, com o mesmo link e o mesmo aceite (`src/rules/invitations.ts`): `company_invitations`, para entrar em uma companhia, e `company_creation_grants`, para criar uma.
- Conta nova só nasce por `POST /api/sign-up`, com convite. O cadastro público do Supabase fica desligado (`auth.enable_signup`), também no projeto da nuvem.
- `SUPABASE_SECRET_KEY` só é usada por `createLogin` (`src/authentication.ts`). `tests/architecture.test.ts` recusa outro uso.
- O link vai só por e-mail. O token nunca aparece em resposta, log ou auditoria; o banco guarda o hash.
- Convite novo cancela o pendente do mesmo e-mail na mesma companhia. Convites de companhias diferentes não se afetam.
- Abrir o link sem nenhum ambiente ativo revoga o convite do membro. Se os ambientes voltarem antes disso, ele vale.
- Senha: mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial. A regra está em `src/http/input.ts` e em `supabase/config.jsonc`: mudou em um, mude no outro.
- O painel do Super Admin Master abre com `asMaster`, que só alcança tabela com `master: true` nas regras. Nunca marque uma tabela com dado de companhia.

**Gestão de usuários da companhia (card #89):**

- As regras ficam em `src/rules/members.ts`: situação, tipo e ambientes de quem já está na lista. Regra nova sobre a pessoa começa por `lockCompanyMember`: trava o vínculo de quem pede e o da pessoa, na ordem do id, e confere de novo quem pede.
- Nunca apague linha de `company_members` nem de `workspace_members`: a chave primária impediria a pessoa de voltar. Use `status`; o vínculo que já existe é reaproveitado.
- `company_members.status` é a situação na companhia; `profiles.status`, no sistema inteiro, só do Super Admin Master. Quem ele desativou não é habilitado pelo administrador da companhia.
- Ambiente inativo pode ser liberado: o acesso começa quando ele voltar.
- Em aberto: quem habilita de novo a pessoa que o Super Admin Master retirar só de uma companhia (mette-money-app#24).

**Tabela do ambiente:** tem `workspace_id`, único `(workspace_id, id)` e, na relação com outra tabela do ambiente, chave estrangeira composta com `workspace_id`. Pessoa citada (ex.: titular) aponta para o vínculo dela, não para `profiles`. O teste do card prova que outra companhia e outro ambiente não leem, não criam e não alteram.

**Operação financeira crítica (D34), sempre com os cinco itens:**

1. uma transação do Drizzle, com rollback integral em falha;
2. trava dos registros envolvidos;
3. idempotência: chave + hash do conteúdo;
4. conferência de `expected_version`, com 409 em conflito;
5. teste de concorrência.

**Exclusão, autoria e auditoria (D35), feitas pelo repositório:**

- Nunca usar `DELETE` em tabela do projeto. Apagar é preencher `deleted_at` e `deleted_by`; `status = 'inactive'` é pausar.
- Toda tabela tem `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` e `deleted_by` (`...controlColumns` em `tables.ts`). O autor é o usuário do login; valor enviado pelo cliente é ignorado.
- A gravação e a linha de `audit_logs` ficam na mesma transação: ou entram as duas, ou nenhuma. A auditoria guarda ator, entidade, id, ação, antes e depois, data e `request_id`.
- Cada tabela declara quais colunas podem ter o valor gravado na auditoria. Nunca segredo nem dado pessoal.
- Consulta comum não devolve linha com `deleted_at` preenchido. Índice único considera só as linhas não apagadas, quando fizer sentido.
- `audit_logs` e `security_events` só recebem inclusões: não têm `updated_at` nem `deleted_at`, e o `app_backend` não tem permissão de alterá-las.
- Nenhuma chave estrangeira com `cascade` ou `set null`.
- Movimento conciliado é estornado. Sair da conta passa pelo backend, que encerra a linha de `device_sessions` (`revoked_at`); linha encerrada não reabre.
- Limite aceito: mudança feita direto no banco, fora do backend, não gera autor nem auditoria. Por isso, dado só muda pelo backend.

**Banco local e `.env` (valem para todas as conversas e pastas):**

- O banco local é um só, e o `.env` também: fica na pasta principal do repositório, a do clone, nunca nas pastas de branch (`git worktree`). `npm run dev`, `npm run db:backend` e `npm run test:integration` o acham sozinhos, de qualquer pasta (`scripts/env-file.ts`).
- Pasta nova não precisa de `.env`: só `npm ci`. Não crie, não copie e não leia um `.env` dentro dela.
- Para ver onde ele está: `git worktree list` mostra a pasta principal na primeira linha.
- `npm run db:backend` troca a senha para todo mundo. Rode só depois de recriar o banco, e então reinicie o backend que estiver ligado. Falha de senha do `app_backend` quer dizer que o banco foi recriado sem ele.
- Recriar o banco apaga os dados de todas as pastas: só com autorização do responsável.
- O `.env` tem segredos: não mostre os valores na conversa, em log, em PR nem em nota para outra conversa. Diga só onde ele fica.
- Branch com migrations diferentes das do banco pode falhar: primeiro traga a `homolog` para a branch.

Storage e Realtime continuam fechados.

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
- **Título do PR** (conferido pelo check "Título no padrão"): `<tipo>: Etapa XX - Card #N / <título>`, ex.: `feat: Etapa 01 - Card #10 / componentes base de interface`. Release: `Homolog -> Main` (descrição com um item por PR que entra: título, resumo e labels; o PR leva as labels de todos esses PRs mais `Release`). Sincronização: `sync: Main -> Homolog`. Sem card (ex.: HotFix urgente): `fix|test|refactor|chore|docs|ci: <título>`; `feat` sempre tem card. Dependabot: `chore(deps): <título>`, sem precisar renomear. Tipos: `feat`, `fix`, `docs`, `chore`, `ci`, `test`, `refactor`. Fonte da regra: `.github/workflows/titulo-pr.yml` (se mudar, mude lá primeiro).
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
npm run db:backend          # sorteia a senha local do app_backend e grava no .env da pasta principal
npm run dev                 # backend em http://127.0.0.1:8888
npm run db:generate -- --name <nome>            # migration com a diferença das tabelas
npm run db:generate -- --custom --name <nome>   # migration vazia, para SQL à mão
npm run typecheck           # tipos (TypeScript)
npm run db:test             # testes do banco (pgTAP)
npm test                    # testes unitários (Vitest, sem banco)
npm run test:integration    # testes de integração (Vitest + Supabase local ligado)
npm run check:secrets
```

Não usar `supabase migration new`: a migration criada por ele fica fora do controle do Drizzle Kit (D34).
