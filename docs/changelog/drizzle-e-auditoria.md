### Drizzle no backend, exclusão lógica e auditoria: regras para os próximos cards (28/12/2026)

- Só documentação. As decisões D33 a D35 estão na especificação (mette-money-app); a implementação começa nos cards #73 e #74, antes do #5.
- D33: todo acesso a dados passa pelo backend Node, com o usuário restrito `app_backend` e o RLS como segunda barreira. O app usa o Supabase só para o login.
- D34: tabelas em TypeScript, migrations geradas pelo Drizzle Kit e operações financeiras críticas em transações do Drizzle, no lugar de RPC. As migrations já aplicadas não mudam; `private.aceitar_convite` será substituída no card #6.
- D35: nada é apagado de verdade; toda linha tem autor e toda alteração fica em `audit_logs`.
- Roteiro do revisor com conferências novas (E4.19, E4.24, E4.40 a E4.44 e E5.12); os códigos existentes não mudaram.
- `.env.example`: nome da variável de conexão do backend, `DATABASE_URL`, ainda sem uso.
