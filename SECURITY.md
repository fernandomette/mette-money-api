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

## Práticas aprovadas, em implementação

Decisão D35 da especificação. Entra no card #74; até lá, não conte com ela:

- Nenhuma exclusão física: o backend não tem permissão de `DELETE` e um gatilho recusa a tentativa.
- Toda alteração registra o autor e vai para `audit_logs`, que só aceita inclusões e não guarda segredos.
