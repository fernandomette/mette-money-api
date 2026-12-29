### Nomes do código e do banco em inglês (29/12/2026)

- Arquivos, funções, variáveis, tipos, tabelas, colunas, restrições, índices, valores fixos, rotas, campos de resposta e códigos de erro passaram para inglês. Só os nomes mudaram: nenhuma regra, permissão ou comportamento.
- Mensagens mostradas à pessoa, comentários, descrições de teste e documentação continuam em português.
- Banco: `nome` virou `name`, `tipo` virou `type`, `inativado_por` virou `deactivated_by` e a marca do Master, `is_admin`, virou `is_master`. Situação: `active` e `inactive`. Papel na companhia: `company_admin` e `member`.
- As migrations antigas saíram. No lugar entraram duas: `initial_schema`, gerada pelo Drizzle Kit, e `backend_role_and_permissions`, com as permissões. A comparação entre o banco antigo e o novo só mostrou diferença de nomes.
- Contrato: `GET /api/verificacao` virou `GET /api/me`, com `user.profile.name`, e `POST /api/sair` virou `POST /api/sign-out`. Todo erro tem `error.code` e `error.message`. O app ainda não chamava nenhuma rota, por isso a troca foi direta.
- `npm run test:integracao` virou `npm run test:integration`.
- **Quem já tem o banco local precisa recriá-lo** (os dados fictícios somem): `npx supabase db reset` e depois `npm run db:backend`.
