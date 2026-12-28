# Política de segurança

## Reportar uma vulnerabilidade

Se você encontrou uma falha de segurança no Mette Money, **não abra uma issue pública**.
Use o recurso **"Report a vulnerability"** na aba *Security* deste repositório (GitHub Private Vulnerability Reporting).

Inclua, se possível: descrição, passos para reproduzir, impacto e versão/commit afetados.

## Escopo

Este repositório contém o backend, o banco de dados e as regras de acesso (RLS) do Mette Money.
O projeto está em desenvolvimento local (versões `0.x`). Não há instância pública em produção.
Nenhum dado real, credencial ou chave deve existir neste repositório; se encontrar algum, reporte imediatamente.

## Práticas adotadas

- Repositório público com verificação automática de segredos em todo commit e push (`scripts/check-secrets.mjs`, `.githooks/`).
- Chaves e senhas apenas em `.env` (ignorado) ou nos painéis das plataformas.
- RLS ativo em todas as tabelas, negando por padrão; isolamento entre ambientes comprovado por testes.
- `anon` e `authenticated`, os papéis da API pública do Supabase, não têm acesso às tabelas.
- Todo acesso a dados passa pelo backend, que confere o login a cada chamada e usa um usuário restrito do banco (`app_backend`), sem ser dono das tabelas e sem ignorar RLS.
- A senha do banco fica só no servidor, nunca no app. A local é sorteada e gravada só no `.env`.
- Respostas de erro e logs do backend não levam SQL, valores enviados nem detalhes internos.
- Dados de exemplo e seeds somente fictícios.
- Segurança baseada em controles verificáveis, não em ocultar o código.

## Isolamento entre ambientes

- O banco só mostra um ambiente a quem tem perfil, vínculo e ambiente ativos e uma sessão aprovada em um dispositivo verificado. Usuário e sessão saem do mesmo token e são conferidos juntos.
- A conferência fica em duas funções `security definer`, com `search_path` fixo e sem parâmetro que diga quem é a pessoa. Só o `app_backend` as executa, e só por dentro das regras de RLS.
- Chaves estrangeiras compostas impedem relação entre ambientes diferentes.
- Objeto novo em `public` nasce sem acesso para `anon`, `authenticated` e `service_role`.
- Storage e Realtime sem nenhuma regra, pasta pública ou tabela transmitida.

Limites conhecidos:

- O banco confia na identidade que o backend informa em cada transação. Quem tiver a senha do `app_backend` pode se passar por qualquer pessoa; por isso ela fica só no servidor.
- Canais públicos do Realtime aceitam conexão com a chave pública. Nenhum dado do banco passa por eles, e o app não os usa.

## Exclusão, autoria e auditoria (D35)

- Nenhuma exclusão física: o backend não tem permissão de `DELETE` e um gatilho recusa `DELETE` e `TRUNCATE` em todas as tabelas.
- O autor de cada mudança é preenchido pelo banco, com o usuário do login conferido; valor enviado no comando é ignorado.
- Toda alteração vai para `audit_logs`, que só aceita inclusões. Cada tabela tem uma lista das colunas que podem ser gravadas: segredos, e-mail e nomes de pessoas e aparelhos ficam de fora.
- Sair da conta encerra a sessão do dispositivo na mesma transação; linha encerrada não volta a valer.

Limite conhecido: quem administra o banco (dono das tabelas) consegue desligar gatilhos. A proteção vale contra o backend, contra os papéis da API e contra engano, não contra o administrador.
