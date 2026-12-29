### Regras saem do banco e vão para o backend (29/12/2026)

- Os gatilhos, as funções SQL e as regras de RLS saíram do banco, por migration nova. As tabelas e os dados não mudaram.
- `src/banco/repositorio.ts` é o único caminho até o banco: filtra pelo ambiente, esconde o que foi apagado, preenche autor e datas e grava a auditoria na mesma transação.
- `src/banco/acesso.ts` é o único lugar que decide quem pode usar qual ambiente.
- Aceitar convite, pausar e remover pessoas do ambiente viraram regras em TypeScript. Ainda não há rota para elas. Ninguém pausa nem remove a si mesmo.
- Rota nova `POST /api/sair`: encerra o login e a liberação do aparelho. `GET /api/verificacao` não mudou.
- `is_admin` segue fora do alcance do backend, e `anon` e `authenticated` continuam sem acesso às tabelas.
- Testes novos recusam regra no banco e uso do Drizzle fora do repositório.
