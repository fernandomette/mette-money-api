### Um `.env` para todas as pastas (30/12/2026)

- O `.env` fica só na pasta principal do repositório, e as pastas de branch (`git worktree`) usam o mesmo. Antes, cada pasta tinha o próprio, e trocar a senha em uma deixava as outras sem acesso ao banco.
- `npm run dev`, `npm run db:backend` e `npm run test:integration` acham o arquivo sozinhos.
- `AGENTS.md` e `README.md` explicam onde ele fica e quando rodar o `db:backend`.
