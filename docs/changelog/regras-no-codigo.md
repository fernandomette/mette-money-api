### Regras no código e CLAUDE.md (29/12/2026)

- `CLAUDE.md` novo, com o jeito de trabalhar e as decisões do responsável. Ele importa o `AGENTS.md`.
- Decisão D38: permissão, autoria e auditoria ficam no código do backend. O banco guarda só dados e estrutura, sem gatilhos, funções SQL nem RLS.
- `AGENTS.md` e o roteiro do revisor seguem a D38. O código atual ainda não mudou: as regras do banco saem em um PR de base.
