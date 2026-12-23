### Etapa 02 — CI com testes de banco e de integração (23/12/2026)

- Check "Testes de banco e integração" (`.github/workflows/ci.yml`): em todo PR para `homolog` ou `main`, liga o Supabase local no GitHub, aplica as migrations do zero e roda os testes unitários, de banco e de integração. Sem secret, nuvem ou deploy.
- `npm run test:integracao`: testes em `tests/integracao/` que fazem login com usuários fictícios e chamam a API local como o app. O `npm test` continua sem precisar de banco.
- Primeiro teste de banco: toda tabela do schema `public` precisa ter RLS ligado; vale automaticamente para as próximas tabelas.
- Falta o teste de isolamento entre ambientes, que depende das tabelas dos cards #2 a #5.
