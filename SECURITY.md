# Política de segurança

## Reportar uma vulnerabilidade

Se você encontrou uma falha de segurança no Mette Money, **não abra uma issue pública**.
Use o recurso **"Report a vulnerability"** na aba *Security* deste repositório (GitHub Private Vulnerability Reporting).

Inclua, se possível: descrição, passos para reproduzir, impacto e versão/commit afetados.

## Escopo

Este repositório contém o backend, com as regras de acesso, e o banco de dados do Mette Money.
O projeto está em desenvolvimento local (versões `0.x`). Não há instância pública em produção.
Nenhum dado real, credencial ou chave deve existir neste repositório; se encontrar algum, reporte imediatamente.

## Práticas adotadas

- Repositório público com verificação automática de segredos em todo commit e push (`scripts/check-secrets.mjs`, `.githooks/`).
- Chaves e senhas apenas em `.env` (ignorado) ou nos painéis das plataformas.
- Acesso negado por padrão: rotas e regras só chegam ao banco por um repositório que exige saber quem é a pessoa e filtra pelo ambiente. Isolamento comprovado por testes.
- `anon` e `authenticated`, os papéis da API pública do Supabase, não têm acesso às tabelas.
- Todo acesso a dados passa pelo backend, que confere o login a cada chamada e usa um usuário restrito do banco (`app_backend`), sem ser dono das tabelas e com as permissões mínimas.
- A senha do banco fica só no servidor, nunca no app. A local é sorteada e gravada só no `.env`.
- Respostas de erro e logs do backend não levam SQL, valores enviados nem detalhes internos.
- Dados de exemplo e seeds somente fictícios.
- Segurança baseada em controles verificáveis, não em ocultar o código.

## Isolamento entre ambientes

- O backend só abre um ambiente para quem tem perfil, companhia, vínculo e ambiente ativos e uma sessão aprovada em um dispositivo verificado. Usuário e sessão saem do mesmo token e são conferidos juntos.
- A conferência fica em um arquivo só, `src/database/access.ts`. O filtro por ambiente é aplicado pelo repositório, e um teste recusa consulta feita fora dele.
- Só o administrador abre a companhia, e por ela não se chega aos dados de dentro dos ambientes.
- Ser Super Admin Master não dá acesso a nenhum ambiente, e ele não entra em companhia alheia sem convite de um administrador dela.
- Chaves estrangeiras compostas impedem relação entre ambientes diferentes.
- Objeto novo em `public` nasce sem acesso para `anon`, `authenticated` e `service_role`.
- Storage e Realtime sem nenhuma regra, pasta pública ou tabela transmitida.

Limites conhecidos:

- O banco não filtra por ambiente: não há RLS (decisão D38). Um erro no repositório ou a senha do `app_backend` em mãos erradas dá acesso às linhas de todos os ambientes nas tabelas liberadas a ele. Por isso o repositório é um só, com testes de acesso cruzado, e a senha fica só no servidor.
- Canais públicos do Realtime aceitam conexão com a chave pública. Nenhum dado do banco passa por eles, e o app não os usa.

## Exclusão, autoria e auditoria (D35)

- Nenhuma exclusão física: o backend não tem permissão de `DELETE` nem `TRUNCATE` em nenhuma tabela.
- O autor de cada mudança é preenchido pelo repositório, com o usuário do login conferido; quem chama não consegue escolher.
- Toda alteração feita pelo backend vai para `audit_logs`, na mesma transação. Nessa tabela o backend só inclui: não lê, não altera e não apaga. Cada tabela tem uma lista das colunas que podem ser gravadas: segredos, e-mail e nomes de pessoas e aparelhos ficam de fora.
- Sair da conta (`POST /api/sign-out`) encerra a sessão do dispositivo e o login; linha encerrada não volta a valer.

Limite conhecido: quem administra o banco (dono das tabelas) consegue alterar e apagar linhas direto, sem deixar autor nem auditoria. A proteção vale contra o backend e contra os papéis da API, não contra o administrador.
