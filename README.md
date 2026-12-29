# Mette Money API

Banco de dados, regras de segurança e backend do **Mette Money**, um controle financeiro familiar.

| Repositório | Conteúdo |
|---|---|
| [mette-money-app](https://github.com/fernandomette/mette-money-app) | Frontend (Expo, web e celular) e documentação principal: especificação, roadmap e plano |
| **mette-money-api** (este) | Backend Node com Drizzle, PostgreSQL via Supabase (tabelas e regras RLS) e testes |

> **Fase atual: desenvolvimento 100% local.** Sem Supabase remoto, sem deploy. Somente dados fictícios.

## Como o frontend usa esta API

```text
mette-money-app  ── login ─────────────────────>  Supabase Auth (devolve o token)

mette-money-app  ── HTTPS + token do usuário ──>  Backend Node (netlify/functions)
                                                   ├─ confere o login e valida a entrada (Zod)
                                                   ├─ abre uma transação do Drizzle ORM
                                                   │  e informa ao banco quem está agindo
                                                   │      │
                                                   │      └──>  PostgreSQL, com o usuário app_backend
                                                   │             └─ RLS: segunda barreira
                                                   └─ devolve a resposta
mette-money-app  <── dados ─────────────────────  (validados com Zod no frontend)
```

O frontend nunca acessa o banco diretamente e nunca recebe chaves privilegiadas nem a senha do banco. O `supabase-js` no app serve só para o login.

> **Situação em 29/12/2026:** o backend existe, só na sua máquina, com uma rota de verificação que devolve o perfil de quem fez login. O banco já recusa `DELETE`, registra o autor de cada mudança, grava a auditoria e separa as companhias e os ambientes. Falta o cadastro por convite (card [#6](https://github.com/fernandomette/mette-money-api/issues/6)). O app ainda não chama o backend.

## Decisões de acesso a dados (D33 a D35)

| Decisão | O que significa na prática |
|---|---|
| **D33** Backend obrigatório | Todo acesso segue app -> backend -> Drizzle -> PostgreSQL. O backend usa um usuário próprio do banco, `app_backend`, que não é dono das tabelas e não ignora RLS. `anon` e `authenticated` não têm acesso às tabelas |
| **D34** Tudo no Drizzle | As tabelas são descritas em TypeScript e o Drizzle Kit gera o SQL em `supabase/migrations`; a Supabase CLI aplica. Operações financeiras críticas são transações do Drizzle, no lugar de funções RPC |
| **D35** Nada é apagado de verdade | Apagar é preencher `deleted_at`. Toda linha guarda quem criou, alterou e apagou, e toda alteração vai para `audit_logs`. O backend não tem permissão de `DELETE` |

O texto completo está na seção 1 da [especificação](https://github.com/fernandomette/mette-money-app/blob/homolog/docs/METTE_MONEY_PROJECT_SPEC.mdx); as regras para quem desenvolve, no [AGENTS.md](AGENTS.md).

## Pré-requisitos

| Ferramenta | Versão | Observação |
|---|---|---|
| Node.js | 24.x (ver `.nvmrc`) | Inclui o npm 11 |
| Git | 2.40+ | |
| Docker | Docker Desktop (Windows/macOS) ou Docker Engine (Linux) | Necessário para o Supabase local |
| WSL2 | somente Windows | Usado pelo Docker Desktop |

O Supabase CLI é instalado pelo próprio projeto (`npm ci`).

### Windows

1. Node.js 24 LTS: `winget install OpenJS.NodeJS.24` ou instalador em <https://nodejs.org>.
2. Git: `winget install Git.Git`.
3. WSL2 (PowerShell **como administrador**), depois reiniciar:
   ```powershell
   wsl --install
   ```
4. Docker Desktop: <https://www.docker.com/products/docker-desktop/> (manter "Use WSL 2").

### Linux (Ubuntu/Debian)

1. Node.js 24 via [nvm](https://github.com/nvm-sh/nvm):
   ```bash
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
   nvm install 24
   ```
2. Git:
   ```bash
   sudo apt update && sudo apt install -y git
   ```
3. Docker Engine: seguir <https://docs.docker.com/engine/install/> e permitir uso sem `sudo`:
   ```bash
   sudo usermod -aG docker $USER   # depois, sair e entrar de novo na sessão
   ```

## Instalação

### 1. Baixar o código e as dependências

```bash
git clone https://github.com/fernandomette/mette-money-api.git
cd mette-money-api
npm ci
```

### 2. Ativar a proteção contra envio de segredos (uma vez por clone)

```bash
git config core.hooksPath .githooks
```

Todo `git commit` e `git push` passam a executar `scripts/check-secrets.mjs` (o push também roda os testes).

### 3. Iniciar o Supabase local

Com o Docker ativo:

```bash
npm run db:start
npm run db:status
```

O `db:status` mostra a URL da **API**, do **Studio** (painel do banco), da **caixa de e-mail de testes** e as chaves locais.

- A *publishable key* e a URL vão para o `.env.local` do **frontend**.
- A *secret key* e a senha do banco nunca vão para o frontend.

> **Windows - portas na rede:** o Docker Desktop publica as portas do Supabase em todas as interfaces (`0.0.0.0`). Mantenha o Firewall do Windows ativo e, como reforço, crie uma regra de bloqueio (PowerShell **como administrador**):
>
> ```powershell
> New-NetFirewallRule -DisplayName "Mette Money - bloquear Supabase local na rede" -Direction Inbound -Protocol TCP -LocalPort 54320-54329 -Action Block -Profile Any
> ```
>
> Linux: o Docker Engine respeita `"ip": "127.0.0.1"` em `/etc/docker/daemon.json`.

### 4. Ligar o backend

```bash
npm run db:migrate
npm run db:backend
npm run dev
```

1. `db:migrate` aplica no banco local as migrations que ainda faltam.
2. `db:backend` sorteia uma senha para o usuário `app_backend` e grava no `.env` os valores de que o backend precisa. Rode uma vez por clone e de novo sempre que recriar o banco; cada execução troca a senha.
3. `dev` liga o backend em <http://127.0.0.1:8888>, sem conta nem login na Netlify.

Para conferir, abra <http://127.0.0.1:8888/api/verificacao>: sem login, a resposta certa é `nao_autenticado` (401).

O `.env` é o único arquivo de configuração local. É ignorado pelo Git e nunca deve ser enviado.

## Mudar uma tabela

1. Altere a descrição em `src/banco/tabelas.ts`.
2. `npm run db:generate -- --name nome_da_mudanca`: o Drizzle Kit compara com a última foto das tabelas (`supabase/migrations/meta`) e escreve em `supabase/migrations` só a diferença.
3. Leia o SQL gerado linha a linha.
4. `npm run db:migrate` aplica no banco local.

Gatilhos, permissões, funções e chaves conferidas só no fim da transação não cabem na descrição em TypeScript. Para eles, `npm run db:generate -- --custom --name nome_da_mudanca` cria uma migration vazia, com SQL escrito à mão. Migration já aplicada não muda.

**Tabela nova** precisa das seis colunas de controle e dos quatro gatilhos e, se for de um ambiente, da chave composta e das regras de RLS (receitas no [AGENTS.md](AGENTS.md)). Se faltar algum, `npm run db:test` diz qual tabela está incompleta.

## Companhias e papéis

Uma pessoa participa de várias companhias, e cada companhia tem vários ambientes. O papel é da companhia: a mesma pessoa pode ser administradora em uma e membro em outra (decisão D36).

| Ação | Membro | Administrador |
|---|---|---|
| Usar ambientes | Só os liberados para ele | Todos os da companhia |
| Criar ambiente | Não | Sim |
| Ativar e desativar ambiente | Não | Só os que ele criou |
| Retirar pessoas da companhia | Não | Sim, inclusive outro administrador e o último |

- Uma companhia nunca enxerga outra, nem numa consulta sem filtro.
- Ambiente desativado pelo Master só volta pelo Master. O banco guarda essa origem, e o comando enviado não a altera.
- Companhia sem administrador: os membros continuam nos ambientes liberados.
- O Master não lê dados financeiros de companhia alheia nem entra nela sem convite de um administrador. O painel dele ainda não existe.

Os casos estão em `supabase/tests/companhias_e_papeis.test.sql` e `tests/integracao/companhias.test.ts`.

## Isolamento entre ambientes

Em toda consulta, o banco pergunta: "quais ambientes esta pessoa pode usar agora?". Só entra na resposta o ambiente em que **tudo** isto vale:

| Conferência | Se falhar |
|---|---|
| Perfil ativo e não apagado | Bloqueia todos os ambientes. Conta inativa é recusada em qualquer chamada, com `conta_inativa` (403) |
| Companhia ativa e não apagada | Bloqueia todos os ambientes dela |
| Vínculo com a companhia ativo e não apagado | Bloqueia só aquela companhia |
| Para membro: ambiente liberado, com vínculo ativo e não apagado | Bloqueia só aquele ambiente |
| Ambiente ativo e não apagado | Bloqueia os dados dele para todos. O administrador ainda o vê na lista, para poder reativar |
| Sessão aprovada, dentro da validade, em dispositivo verificado e não revogado | Bloqueia todos os ambientes; a pessoa só lê o próprio perfil |

- A conferência fica em um lugar só, a função `private.ambientes_liberados`, e vale já na chamada seguinte à mudança.
- Membro lê o ambiente e os vínculos dele. Só o administrador da companhia tira ou devolve o ambiente de alguém.
- Uma linha não consegue apontar para outra de um ambiente diferente: a chave estrangeira leva o `workspace_id` junto.
- Quem tenta por fora do backend (API do Supabase, GraphQL, funções, arquivos ou tempo real) não alcança nada, com ou sem login.

Para ver o isolamento na prática: `npm run db:test` e `npm run test:integracao`. Os casos estão em `supabase/tests/isolamento_entre_ambientes.test.sql` e `tests/integracao/isolamento.test.ts`.

## Exclusão, autoria e auditoria

| Pergunta | Resposta |
|---|---|
| Como apagar uma linha? | Preenchendo `deleted_at`. Ela some das consultas seguintes; só a transação que apagou ainda a enxerga, até terminar. `DELETE` e `TRUNCATE` são recusados com `exclusao_proibida`, até para o administrador do banco. `status = 'inativo'` é outra coisa: pausar |
| Quem preenche o autor? | O banco, com o usuário do login conferido. O valor enviado no comando é ignorado |
| E sem usuário (seed, administração, serviço de login)? | O autor fica vazio, e `db_role`, em `audit_logs`, mostra por qual usuário do banco a mudança entrou |
| O que vai para `audit_logs`? | Autor, tabela, id, ação (`criar`, `alterar`, `apagar`, `restaurar`), nomes das colunas que mudaram, antes e depois, data e `request_id` |
| O que fica de fora? | Hash, token, código, e-mail, nome de pessoa e de aparelho. Se um deles mudar, aparece só o nome da coluna |
| E quando a pessoa sai da conta? | A linha de `device_sessions` é encerrada (`revoked_at`) na mesma hora e não reabre |

Para ver as últimas mudanças, no **SQL Editor** do Studio local (endereço em `npm run db:status`):

```sql
select created_at, actor_id, db_role, entidade, acao, campos, antes, depois, request_id
from private.audit_logs order by created_at desc limit 20;
```

O `request_id` é o mesmo do cabeçalho `x-request-id` da resposta e do log de erro do backend.

## Scripts

| Script | O que faz |
|---|---|
| `npm run db:start` / `db:stop` / `db:status` | Liga, desliga e mostra o Supabase local |
| `npm run dev` | Backend local em <http://127.0.0.1:8888> |
| `npm run db:migrate` | Aplica no banco local as migrations novas |
| `npm run db:backend` | Sorteia a senha local do `app_backend` e grava no `.env` |
| `npm run db:generate` | Gera a migration a partir das tabelas em TypeScript |
| `npm run typecheck` | Confere os tipos (TypeScript) |
| `npm run db:test` | Testes do banco (RLS, restrições, gatilhos e funções), em pgTAP; exige o Supabase local ligado |
| `npm test` | Testes unitários (Vitest), sem banco |
| `npm run test:integracao` | Testes de integração (Vitest): fazem login com usuários fictícios e chamam a API local e o backend, como o app fará. Exige o Supabase local ligado e o `npm run db:backend` já executado |
| `npm run check:secrets` | Procura arquivos e segredos proibidos |
| `npm run check:changelog` | Confere o nome e o formato dos arquivos de `docs/changelog/` |
| `npm run changelog:release` | Junta os arquivos de `docs/changelog/` no `docs/CHANGELOG.md` e os apaga; só na preparação da release |

## Testes automáticos no GitHub (CI)

Todo PR para `homolog` ou `main`, e todo merge nelas, roda `.github/workflows/ci.yml` numa máquina temporária do GitHub. O check se chama **"Testes de banco e integração"** e faz, em ordem:

1. instala as dependências, procura segredos, confere os tipos e roda os testes unitários;
2. liga o Supabase local (banco, login, API, arquivos e tempo real), aplica as migrations do zero e libera a entrada do backend com uma senha sorteada na hora;
3. roda os testes de banco (`supabase/tests/`) e os de integração (`tests/integracao/`);
4. desliga tudo e descarta o banco.

Não usa secret, projeto na nuvem nem dado real. Para repetir os testes na sua máquina, com o Docker ligado:

```bash
npm run db:start
npm run db:migrate
npm run db:backend
npm run db:test
npm run test:integracao
```

Os testes de integração criam usuários fictícios novos a cada execução. Os que têm perfil ficam no banco local, porque nada pode ser apagado; isso não atrapalha as próximas execuções. O backend testado usa o `.env`; o resto vem direto do Supabase local. Eles se recusam a rodar contra um endereço remoto.

Para conferir se `src/banco/tabelas.ts` e o banco são iguais, um dos testes cria as tabelas em TypeScript num banco temporário, compara as duas descrições feitas pelo PostgreSQL e apaga o temporário.

## Compatibilidade com o frontend

App e API são publicados separadamente. Para que uma publicação nunca quebre a outra:

- Nunca remover ou renomear rota, parâmetro ou campo de resposta que o frontend usa, nem tabela ou coluna de que essas respostas dependem.
- Mudanças são **aditivas**: novos campos e novas rotas podem entrar a qualquer momento.
- Para retirar algo: primeiro o frontend deixa de usar e é publicado; depois a API remove, em outro PR.

## Fluxo de trabalho

Branches permanentes, ambas protegidas (só recebem Pull Request, sem force push, sem exclusão):

| Branch | Papel |
|---|---|
| `main` | Produção |
| `homolog` | Homologação: base de todo trabalho não urgente |

| Tipo | Sai de | PR para |
|---|---|---|
| Feature, Fix, Documentation | `homolog` | `homolog` |
| HotFix, HotFeature | `main` | `main`, seguido de PR `main -> homolog` |
| Release | `homolog` | `main` |

```bash
git switch homolog
git pull
git switch -c feat/nome-da-tarefa
# ... trabalhar e commitar ...
git push -u origin feat/nome-da-tarefa
gh pr create --base homolog --title "feat: Etapa 01 - Card #10 / componentes base de interface"
```

**Changelog:** cada PR cria o próprio arquivo em `docs/changelog/` (ex.: `etapa-01-card-14.md`) e não edita o `docs/CHANGELOG.md`, para PRs em paralelo não entrarem em conflito. O check **"Changelog do card"** (`.github/workflows/changelog.yml`) confere. Na release, `npm run changelog:release` junta tudo; o passo a passo está em [`docs/changelog/README.md`](docs/changelog/README.md).

As tarefas ficam no quadro Kanban compartilhado com o frontend.

Título do PR: `<tipo>: Etapa XX - Card #N / <título>` (etapa e card do quadro). Releases usam `Homolog -> Main` (descrição com um item por PR que entra: título, resumo e labels) e sincronizações `sync: Main -> Homolog`; trabalho sem card (ex.: HotFix urgente) usa `fix|test|refactor|chore|docs|ci: <título>`, e `feat` sempre tem card. O check **"Título no padrão"** (`.github/workflows/titulo-pr.yml`) fica vermelho se o título sair do padrão; para corrigir, edite o título no GitHub.

## Segurança do repositório

> **Este repositório é público.** Tudo que é enviado com `git push` fica visível para qualquer pessoa, para sempre no histórico.

- Vai para o Git: migrations, testes, código do backend, documentação e seed **fictício**.
- **Nunca** vai para o Git: `.env`, chaves, senhas, backups, planilhas, dumps, dados reais.
- Se um segredo for enviado por engano: **revogue a chave imediatamente**. Apagar o arquivo não remove do histórico.
- `npx supabase db reset` apaga o banco local: use apenas com dados fictícios.
- **GitHub não é backup do banco de dados.**

Checklist antes de cada push: `git status`, `git diff --cached --stat`, ler o diff procurando dados reais, e deixar os hooks rodarem.

## Estrutura

```text
supabase/config.jsonc   configuração do Supabase local
src/banco/tabelas.ts    tabelas e regras de RLS descritas em TypeScript
src/                    login, conexão, transação e respostas do backend
netlify/functions/      rotas do backend, um arquivo por rota
supabase/migrations/    tabelas, RLS, gatilhos e permissões (SQL versionado)
supabase/tests/         testes do banco (isolamento, exclusão, autoria e auditoria)
supabase/seed.sql       dados fictícios
tests/                  testes unitários (sem banco)
tests/integracao/       testes de integração (API e backend locais, usuários fictícios)
.github/workflows/      CI e conferências automáticas dos PRs
scripts/                servidor local, preparo do backend, verificador de segredos e changelog
.githooks/              hooks do Git
docs/                   changelog da API
```

## Licença

A definir. Até lá, todos os direitos reservados.
