# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

O que ainda não foi lançado fica em [`docs/changelog/`](changelog/README.md), um arquivo por card. `npm run changelog:release` junta tudo aqui.

## [Release 30/12/2026] (homolog -> main)

### Um `.env` para todas as pastas (30/12/2026)

- O `.env` fica só na pasta principal do repositório, e as pastas de branch (`git worktree`) usam o mesmo. Antes, cada pasta tinha o próprio, e trocar a senha em uma deixava as outras sem acesso ao banco.
- `npm run dev`, `npm run db:backend` e `npm run test:integration` acham o arquivo sozinhos.
- `AGENTS.md` e `README.md` explicam onde ele fica e quando rodar o `db:backend`.

### Versão da API no ar (29/12/2026)

- Abrir o endereço da API sem rota (`/` ou `/api`) mostra que ela está no ar, a versão e o commit (`name`, `status`, `version` e `commit`). Não pede login.
- A versão vem do `package.json`, que passa a `0.2.0` (Etapa 02) e sobe a cada release.
- Toda resposta de erro ganha o campo `version`, ao lado de `erro`. O resto das rotas não mudou.
- Regra nova no `CLAUDE.md`: todo nome criado no código é em inglês.

### Regras saem do banco e vão para o backend (29/12/2026)

- Os gatilhos, as funções SQL e as regras de RLS saíram do banco, por migration nova. As tabelas e os dados não mudaram.
- `src/banco/repositorio.ts` é o único caminho até o banco: filtra pelo ambiente, esconde o que foi apagado, preenche autor e datas e grava a auditoria na mesma transação.
- `src/banco/acesso.ts` é o único lugar que decide quem pode usar qual ambiente.
- Aceitar convite, pausar e remover pessoas do ambiente viraram regras em TypeScript. Ainda não há rota para elas. Ninguém pausa nem remove a si mesmo.
- Rota nova `POST /api/sair`: encerra o login e a liberação do aparelho. `GET /api/verificacao` não mudou.
- `is_admin` segue fora do alcance do backend, e `anon` e `authenticated` continuam sem acesso às tabelas.
- Testes novos recusam regra no banco e uso do Drizzle fora do repositório.

### Drizzle no backend, exclusão lógica e auditoria: regras para os próximos cards (28/12/2026)

- Só documentação. As decisões D33 a D35 estão na especificação (mette-money-app); a implementação começa nos cards #73 e #74, antes do #5.
- D33: todo acesso a dados passa pelo backend Node, com o usuário restrito `app_backend` e o RLS como segunda barreira. O app usa o Supabase só para o login.
- D34: tabelas em TypeScript, migrations geradas pelo Drizzle Kit e operações financeiras críticas em transações do Drizzle, no lugar de RPC. As migrations já aplicadas não mudam; `private.aceitar_convite` será substituída no card #6.
- D35: nada é apagado de verdade; toda linha tem autor e toda alteração fica em `audit_logs`.
- Roteiro do revisor com conferências novas (E4.19, E4.24, E4.40 a E4.44 e E5.12); os códigos existentes não mudaram.
- `.env.example`: nome da variável de conexão do backend, `DATABASE_URL`, ainda sem uso.

### Etapa 02 - Perfis, status global e `is_admin` protegido (26/12/2026)

- Tabela `profiles`: usuário, nome e status global (`ativo` ou `inativo`). Usuário com perfil não pode ser apagado, só inativado, para preservar o histórico.
- `is_admin` fica em `private.user_privileges`, fora da API e com valor inicial `false`. Só muda por acesso administrativo ao banco (D29).
- Acesso negado por padrão nas duas tabelas: nenhum papel da API tem permissão, nem o do backend, e o RLS está ligado sem políticas. A leitura do próprio perfil será liberada com a verificação de dispositivo.
- Testes do T02 no banco e pela API local: usuário comum não se promove, não lê perfis e não muda o próprio status.

### Etapa 02 - Ambientes, membros e convites (26/12/2026)

- Tabelas `workspaces` (ambientes) e `workspace_members` (vínculos, com papel `membro`, `admin` ou `proprietario`). Cada ambiente tem exatamente um proprietário, sempre ativo e igual ao `owner_id`: o próprio banco recusa qualquer divergência.
- Convites em `private.workspace_invitations` e autorizações para criar ambiente em `private.workspace_creation_grants`, fora da API. O token é aleatório e só o hash é guardado. Validade de até 7 dias.
- Função interna `private.aceitar_convite`: confere e consome o convite numa única transação. Ainda não é chamada por ninguém; o cadastro por convite (card #6) vai usá-la.
- Acesso negado por padrão nas quatro tabelas, como em `profiles`.
- Testes do T05: convite reutilizado, vencido, revogado ou com outro e-mail é negado sem criar vínculo, e dois aceites ao mesmo tempo criam um vínculo só.
- Pacote `postgres` adicionado só para desenvolvimento: abre as duas conexões do teste de aceites simultâneos.

### Etapa 02 - Dispositivos, desafios e eventos de segurança (26/12/2026)

- Quatro tabelas no schema `private`, fora da API: `user_devices` (navegadores aprovados), `device_sessions` (sessões de login liberadas), `security_challenges` (códigos enviados por e-mail) e `security_events` (histórico de segurança).
- A credencial do navegador é aleatória e só o hash é guardado. O código por e-mail também só entra como hash.
- O banco recusa liberar uma sessão com o dispositivo de outra pessoa. A liberação vale até 30 dias e some quando a pessoa sai da conta.
- O histórico só aceita inclusão: alterar, apagar ou truncar é recusado, até para o administrador do banco. Ele não tem campo de texto livre, para não haver onde escrever código, token ou senha.
- Acesso negado por padrão nas quatro tabelas, como nos cards anteriores. Nenhum fluxo as usa ainda: o envio do código é o card #8 e a conferência da sessão é o card #9.

### Etapa 02 - RLS e isolamento entre ambientes (28/12/2026)

- O banco só mostra um ambiente a quem tem perfil, vínculo e ambiente ativos, nenhum deles apagado, e sessão aprovada em um dispositivo verificado. Vale já na chamada seguinte à mudança.
- A conferência fica em um lugar só (`private.ambientes_liberados`), pronta para as tabelas financeiras, e roda uma vez por consulta.
- O backend passa a ler ambientes e vínculos. Admin e proprietário podem pausar ou remover um membro; o vínculo do proprietário não muda por aí.
- Exclusão lógica funciona pelo backend: a linha some das próximas consultas e o backend não a restaura.
- Alterar o próprio perfil passa a exigir sessão aprovada. Ler o próprio perfil continua possível sem ela.
- Conta inativa é recusada em qualquer chamada ao backend (403 `conta_inativa`), mesmo com o login ainda aberto.
- Chave composta `(workspace_id, id)` como padrão das tabelas de ambiente, com teste que aponta tabela futura fora dele.
- Objeto novo em `public` já nasce fechado para `anon`, `authenticated` e `service_role`; antes, cada migration precisava lembrar.
- Testes de acesso cruzado pelo backend, pela API do Supabase, GraphQL, funções, arquivos e tempo real. O CI passa a ligar Storage e Realtime.

### Etapa 02 - Cadastro somente por convite (30/12/2026)

- Só entra quem recebeu convite. O cadastro público do Supabase foi desligado, e a conta é criada pelo backend.
- O administrador da companhia convida pelo e-mail, com o papel e, para membro, os ambientes. O Super Admin Master convida para criar uma companhia, e cada convite cria uma só (T36).
- O convite passa a ser da companhia, não mais do ambiente. É só para quem ainda não está na lista: quem já está não recebe convite.
- Convite novo cancela o anterior do mesmo e-mail só na mesma companhia. Se nenhum ambiente estiver ativo ao abrir o link, o convite é revogado.
- Lista de usuários da companhia, com os convites pendentes, revogados e vencidos separados. O administrador pode cancelar um convite.
- Senha: mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial.
- Rotas novas: `/api/sign-up`, `/api/invitations`, `/api/invitations/lookup`, `/api/invitations/accept`, `/api/invitations/revoke`, `/api/master/invitations`, `/api/company-users` e `/api/workspaces`.
- Nesta fase, o e-mail do convite chega ao Mailpit, a caixa de teste local.
- Migrations refeitas sem o que não tinha mais uso: `workspace_invitations`, `workspace_creation_grants`, `workspaces.owner_id` e `workspace_members.role`. O banco local precisa ser recriado.
- `AGENTS.md` ganha a tabela com os três perfis: Super Admin Master, administrador da companhia e membro.

### Etapa 02 - CI com testes de banco e de integração (23/12/2026)

- Check "Testes de banco e integração" (`.github/workflows/ci.yml`): em todo PR para `homolog` ou `main`, liga o Supabase local no GitHub, aplica as migrations do zero e roda os testes unitários, de banco e de integração. Sem secret, nuvem ou deploy.
- `npm run test:integracao`: testes em `tests/integracao/` que fazem login com usuários fictícios e chamam a API local como o app. O `npm test` continua sem precisar de banco.
- Primeiro teste de banco: toda tabela do schema `public` precisa ter RLS ligado; vale automaticamente para as próximas tabelas.
- Falta o teste de isolamento entre ambientes, que depende das tabelas dos cards #2 a #5.

### Etapa 02 - Backend local com Drizzle e usuário restrito (28/12/2026)

- Primeira rota do backend, `GET /api/verificacao`: confere o login no Supabase Auth e devolve o perfil de quem chamou. Token de quem já saiu da conta é recusado na hora. `npm run dev` liga o backend na própria máquina, sem conta na Netlify.
- Usuário `app_backend` no banco: não é dono das tabelas, não ignora RLS e hoje só lê o próprio perfil e altera o próprio nome. O backend se recusa a ligar com outro usuário.
- Toda operação roda em transação do Drizzle, com a identidade válida só dentro dela. Mesmo sem filtro na consulta, o banco não entrega nem altera a linha de outra pessoa.
- Erros respondem 401, 405, 422, 500 ou 503 com código e mensagem, sem detalhe interno. O log leva só o tipo e o código do erro.
- As 10 tabelas existentes estão descritas em `src/banco/tabelas.ts`, e as migrations novas saem do Drizzle Kit (`npm run db:generate`). As já aplicadas não mudaram.
- O CI confere os tipos e se as tabelas em TypeScript e no banco são iguais.
- `npm run db:backend` sorteia a senha local do `app_backend` e a grava só no `.env`.

### Etapa 02 - Exclusão lógica, autoria e auditoria (28/12/2026)

- Nada é apagado de verdade: `DELETE` e `TRUNCATE` são recusados em todas as tabelas, até para o administrador do banco. Apagar é preencher `deleted_at`.
- As nove tabelas que mudam ganharam `deleted_at`, `created_by`, `updated_by` e `deleted_by`. O banco preenche o autor com o usuário do login; valor enviado é ignorado.
- Tabela `private.audit_logs`: quem mudou o quê, quando, antes e depois, com o `request_id` da chamada. Só aceita inclusão. Segredos, e-mail e nomes de pessoas e aparelhos não são gravados; quando mudam, fica só o nome da coluna.
- Sair da conta encerra a linha de `device_sessions` em vez de apagá-la. Linha encerrada não reabre, e a sessão liberada precisa ser do mesmo usuário.
- Convite, ambiente ou perfil apagado não vale no aceite de convite, e o backend não lê nem altera perfil apagado.
- Convite apagado libera um novo para o mesmo e-mail; token e credencial apagados nunca são reaproveitados.
- Testes pelo catálogo do banco acusam tabela futura sem as colunas, os gatilhos ou o bloqueio, e chave estrangeira em cascata.
- Os testes de integração não apagam mais os usuários fictícios que têm perfil: usam pessoas novas a cada execução.

### Etapa 02 - Companhias e papéis por companhia (29/12/2026)

- Companhia acima do ambiente: cada pessoa participa de várias, e uma nunca enxerga outra (D36).
- O papel passa a ser da companhia: administrador usa todos os ambientes dela; membro, só os liberados. O papel de proprietário do ambiente deixa de existir.
- Administrador cria ambientes, ativa e desativa só os que criou, e pausa ou retira pessoas, inclusive outro administrador, mas não a si mesmo. Sem administrador, os membros continuam nos ambientes liberados.
- Ambiente desativado pelo Master só volta pelo Master. Companhia inativa bloqueia todos os ambientes dela na chamada seguinte.
- Master não lê dados de companhia alheia nem entra nela, com qualquer papel, sem convite de um administrador.
- Convite só vale enquanto quem convidou for administrador da companhia, além do prazo de 7 dias.
- Tudo isso é regra em TypeScript (`src/regras` e `src/banco/acesso.ts`), sem gatilho, função SQL nem RLS (D38). Ainda não há rota para elas.
- Não há conversão de dados antigos: banco local com ambientes de antes precisa ser recriado. `owner_id` e o papel antigo do vínculo ficam sem uso.
- O convite atual continua funcionando e passa a criar também o vínculo com a companhia; o card #6 o substitui.

### Nomes do código e do banco em inglês (29/12/2026)

- Arquivos, funções, variáveis, tipos, tabelas, colunas, restrições, índices, valores fixos, rotas, campos de resposta e códigos de erro passaram para inglês. Só os nomes mudaram: nenhuma regra, permissão ou comportamento.
- Mensagens mostradas à pessoa, comentários, descrições de teste e documentação continuam em português.
- Banco: `nome` virou `name`, `tipo` virou `type`, `inativado_por` virou `deactivated_by` e a marca do Master, `is_admin`, virou `is_master`. Situação: `active` e `inactive`. Papel na companhia: `company_admin` e `member`.
- As migrations antigas saíram. No lugar entraram duas: `initial_schema`, gerada pelo Drizzle Kit, e `backend_role_and_permissions`, com as permissões. A comparação entre o banco antigo e o novo só mostrou diferença de nomes.
- Contrato: `GET /api/verificacao` virou `GET /api/me`, com `user.profile.name`, e `POST /api/sair` virou `POST /api/sign-out`. Todo erro tem `error.code` e `error.message`. O app ainda não chamava nenhuma rota, por isso a troca foi direta.
- `npm run test:integracao` virou `npm run test:integration`.
- **Quem já tem o banco local precisa recriá-lo** (os dados fictícios somem): `npx supabase db reset` e depois `npm run db:backend`.

### PRs do Dependabot (29/12/2026)

- O check "Título no padrão" aceita `chore(deps): <título>` e `chore(deps-dev): <título>`, o formato que o Dependabot usa.
- A revisão automática passa a rodar também nos PRs do Dependabot. Ela não instala nem executa o pacote novo: lê a mudança, o `npm audit` e o resultado do CI.
- Exige o secret `CLAUDE_CODE_OAUTH_TOKEN` cadastrado também na área "Dependabot" dos secrets do repositório.

### Regras no código e CLAUDE.md (29/12/2026)

- `CLAUDE.md` novo, com o jeito de trabalhar e as decisões do responsável. Ele importa o `AGENTS.md`.
- Decisão D38: permissão, autoria e auditoria ficam no código do backend. O banco guarda só dados e estrutura, sem gatilhos, funções SQL nem RLS.
- `AGENTS.md` e o roteiro do revisor seguem a D38. O código atual ainda não mudou: as regras do banco saem em um PR de base.

## [Release 25/12/2026] (homolog -> main)

### Changelog por card (19/12/2026)

- Cada PR passa a criar o próprio arquivo em `docs/changelog/`, em vez de editar o `docs/CHANGELOG.md`: PRs em paralelo deixam de entrar em conflito por causa do changelog.
- `npm run changelog:release` junta os arquivos numa seção nova do `CHANGELOG.md` antes do PR `Homolog -> Main`; `npm run check:changelog` confere o formato.
- Check "Changelog do card" no GitHub: vermelho se faltar o arquivo do card ou se o PR editar o `CHANGELOG.md`.
- Histórico corrigido: entradas já lançadas saíram de "Não lançado" e foram para a release do PR #63.

### Padrão de título dos PRs (14/12/2026)

- Novo workflow `.github/workflows/titulo-pr.yml` (check "Título no padrão"): confere se o título do PR segue `<tipo>: Etapa XX - Card #N / <título>`, `release: Homolog -> Main`, `sync: Main -> Homolog` ou `fix|test|refactor|chore|docs|ci: <título>` (trabalho sem card; `feat` sempre tem card).
- Padrão registrado no `AGENTS.md`, no modelo de PR e no README.

### Título das releases (15/12/2026)

- O check "Título no padrão" passa a aceitar `Homolog -> Main` (sem o prefixo `release:`) como título das releases.
- Padrão da descrição da release registrado no `AGENTS.md` e no README: um item por PR que entra (título, resumo e labels), e o PR leva as labels de todos esses PRs mais `Release`.

## [Release 14/12/2026] - PR #63 (homolog -> main)

- Branches mescladas passam a ser apagadas automaticamente (*Automatically delete head branches*); `main` e `homolog` são preservadas pelos rulesets.
- Label `Release` criada para os PRs `homolog -> main`.

### Ajustes na revisão automática de PR (14/12/2026)

- Lint passa a rodar quando o repositório tem só um dos formatos de configuração do ESLint (antes era dado como "não rodou").
- Comentários comuns no PR não cancelam mais uma revisão em andamento; só um push novo cancela.
- Comentários da revisão citam sempre o ID exato do roteiro; o resumo das checagens aparece também no log.
- O revisor só comenta: edição, commit e push ficam bloqueados e a API do GitHub é usada só para leitura.

## [Release 14/12/2026] - PR #59 (homolog -> main)

Segundo release do repositório. PR entregue: #58.

### Revisão automática de PR (14/12/2026)

- Roteiro de revisão do tech lead em `docs/REVISOR_DE_PR.md`: etapas, IDs, tipo e severidade de cada verificação.
- Workflow `.github/workflows/revisao-pr.yml`: a cada PR aberto ou atualizado (e com `@claude revise`), roda as checagens automáticas e o Claude comenta nas linhas do código seguindo o roteiro. Não aprova nem faz merge.
- Requer o app Claude do GitHub instalado e o secret `CLAUDE_CODE_OAUTH_TOKEN`.

## [Release 14/12/2026] - PR #56 (homolog -> main)

Primeiro release do repositório. Issue entregue: #1.

### Criação do repositório (14/12/2026)

- Repositório separado do frontend: o Mette Money passa a ter dois repositórios (`mette-money-app` e `mette-money-api`).
- Configuração do Supabase local trazida do app (`supabase/config.jsonc`, `project_id` = `mette-money-api`, analytics desativado no Windows) e seed fictício.
- Mesmas proteções do app: verificador de segredos, hooks pre-commit e pre-push, `.gitattributes`, `SECURITY.md`, template de PR.
- Branches `main` e `homolog` protegidas por rulesets (somente PR, sem force push, sem exclusão).
- Regra de compatibilidade da API com o frontend registrada no README e no `AGENTS.md`.
- Revisão do PR #7: um único `.env` organizado por seções, `supabase/.gitignore` redundante removido e `supabase/config.jsonc` enxuto (500 para 222 linhas).
