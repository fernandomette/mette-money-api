### Etapa 02 - Backend local com Drizzle e usuário restrito (28/12/2026)

- Primeira rota do backend, `GET /api/verificacao`: confere o login no Supabase Auth e devolve o perfil de quem chamou. Token de quem já saiu da conta é recusado na hora. `npm run dev` liga o backend na própria máquina, sem conta na Netlify.
- Usuário `app_backend` no banco: não é dono das tabelas, não ignora RLS e hoje só lê o próprio perfil e altera o próprio nome. O backend se recusa a ligar com outro usuário.
- Toda operação roda em transação do Drizzle, com a identidade válida só dentro dela. Mesmo sem filtro na consulta, o banco não entrega nem altera a linha de outra pessoa.
- Erros respondem 401, 405, 422, 500 ou 503 com código e mensagem, sem detalhe interno. O log leva só o tipo e o código do erro.
- As 10 tabelas existentes estão descritas em `src/banco/tabelas.ts`, e as migrations novas saem do Drizzle Kit (`npm run db:generate`). As já aplicadas não mudaram.
- O CI confere os tipos e se as tabelas em TypeScript e no banco são iguais.
- `npm run db:backend` sorteia a senha local do `app_backend` e a grava só no `.env`.
