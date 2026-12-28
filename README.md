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

> **Situação em 28/12/2026:** este é o desenho aprovado, ainda não implementado. Hoje existem as tabelas dos cards #2, #3 e #4, sem acesso para nenhum papel da API. O backend entra no card [#73](https://github.com/fernandomette/mette-money-api/issues/73); exclusão lógica, autoria e auditoria, no [#74](https://github.com/fernandomette/mette-money-api/issues/74).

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

### 3. Criar o arquivo de configuração local

**Windows (PowerShell):**

```powershell
Copy-Item .env.example .env
```

**Linux / macOS:**

```bash
cp .env.example .env
```

O `.env` é o único arquivo de configuração local, organizado por seções. É ignorado pelo Git e nunca deve ser enviado.

### 4. Iniciar o Supabase local

Com o Docker ativo:

```bash
npm run db:start
npm run db:status
```

O `db:status` mostra a URL da **API**, do **Studio** (painel do banco), da **caixa de e-mail de testes** e as chaves locais.

- A *publishable key* e a URL vão para o `.env.local` do **frontend**.
- A *secret key* e a senha do banco ficam somente no `.env` **deste** repositório.

> **Windows - portas na rede:** o Docker Desktop publica as portas do Supabase em todas as interfaces (`0.0.0.0`). Mantenha o Firewall do Windows ativo e, como reforço, crie uma regra de bloqueio (PowerShell **como administrador**):
>
> ```powershell
> New-NetFirewallRule -DisplayName "Mette Money - bloquear Supabase local na rede" -Direction Inbound -Protocol TCP -LocalPort 54320-54329 -Action Block -Profile Any
> ```
>
> Linux: o Docker Engine respeita `"ip": "127.0.0.1"` em `/etc/docker/daemon.json`.

## Scripts

| Script | O que faz |
|---|---|
| `npm run db:start` / `db:stop` / `db:status` | Liga, desliga e mostra o Supabase local |
| `npm run db:test` | Testes do banco (RLS, restrições, gatilhos e funções), em pgTAP; exige o Supabase local ligado |
| `npm test` | Testes unitários (Vitest), sem banco |
| `npm run test:integracao` | Testes de integração (Vitest): fazem login com usuários fictícios e chamam a API local; a partir do card #73, também o backend, como o app fará. Exige o Supabase local ligado |
| `npm run check:secrets` | Procura arquivos e segredos proibidos |
| `npm run check:changelog` | Confere o nome e o formato dos arquivos de `docs/changelog/` |
| `npm run changelog:release` | Junta os arquivos de `docs/changelog/` no `docs/CHANGELOG.md` e os apaga; só na preparação da release |

## Testes automáticos no GitHub (CI)

Todo PR para `homolog` ou `main`, e todo merge nelas, roda `.github/workflows/ci.yml` numa máquina temporária do GitHub. O check se chama **"Testes de banco e integração"** e faz, em ordem:

1. instala as dependências, procura segredos e roda os testes unitários;
2. liga o Supabase local (só banco, login e API) e aplica as migrations do zero;
3. roda os testes de banco (`supabase/tests/`) e os de integração (`tests/integracao/`);
4. desliga tudo e descarta o banco.

Não usa secret, projeto na nuvem nem dado real. Para repetir os testes na sua máquina, com o Docker ligado:

```bash
npm run db:start
npm run db:test
npm run test:integracao
```

Os testes de integração criam usuários fictícios e os apagam no fim. Eles leem o endereço e as chaves direto do Supabase local (não precisam do `.env`) e se recusam a rodar contra um endereço remoto.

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
supabase/migrations/    tabelas, RLS, gatilhos e permissões (SQL versionado)
supabase/tests/         testes do banco (isolamento, saldos, concorrência)
supabase/seed.sql       dados fictícios
netlify/functions/      backend Node com Drizzle, a partir do card #73 (hoje vazio)
tests/                  testes unitários (sem banco)
tests/integracao/       testes de integração (API local, usuários fictícios)
.github/workflows/      CI e conferências automáticas dos PRs
scripts/                verificador de segredos
.githooks/              hooks do Git
docs/                   changelog da API
```

## Licença

A definir. Até lá, todos os direitos reservados.
