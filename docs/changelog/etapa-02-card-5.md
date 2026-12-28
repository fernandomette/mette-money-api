### Etapa 02 - RLS e isolamento entre ambientes (28/12/2026)

- O banco só mostra um ambiente a quem tem perfil, vínculo e ambiente ativos, nenhum deles apagado, e sessão aprovada em um dispositivo verificado. Vale já na chamada seguinte à mudança.
- A conferência fica em um lugar só (`private.ambientes_liberados`), pronta para as tabelas financeiras, e roda uma vez por consulta.
- O backend passa a ler ambientes e vínculos. Admin e proprietário podem pausar ou remover um membro; o vínculo do proprietário não muda por aí.
- Exclusão lógica funciona pelo backend: a linha some das próximas consultas e o backend não a restaura.
- Alterar o próprio perfil passa a exigir sessão aprovada. Ler o próprio perfil continua possível sem ela.
- Conta inativa é recusada em qualquer chamada ao backend (403 `conta_inativa`), mesmo com o login ainda aberto.
- Chave composta `(workspace_id, id)` como padrão das tabelas de ambiente, com teste que aponta tabela futura fora dele.
- Objeto novo em `public` já nasce fechado para `anon`, `authenticated` e `service_role`; antes, cada migration precisava lembrar.
- Testes de acesso cruzado pelo backend, pela API do Supabase, GraphQL, funções, arquivos e tempo real. O CI passa a ligar Storage e Realtime.
