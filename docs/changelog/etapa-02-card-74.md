### Etapa 02 - Exclusão lógica, autoria e auditoria (28/12/2026)

- Nada é apagado de verdade: `DELETE` e `TRUNCATE` são recusados em todas as tabelas, até para o administrador do banco. Apagar é preencher `deleted_at`.
- As nove tabelas que mudam ganharam `deleted_at`, `created_by`, `updated_by` e `deleted_by`. O banco preenche o autor com o usuário do login; valor enviado é ignorado.
- Tabela `private.audit_logs`: quem mudou o quê, quando, antes e depois, com o `request_id` da chamada. Só aceita inclusão. Segredos, e-mail e nomes de pessoas e aparelhos não são gravados; quando mudam, fica só o nome da coluna.
- Sair da conta encerra a linha de `device_sessions` em vez de apagá-la. Linha encerrada não reabre, e a sessão liberada precisa ser do mesmo usuário.
- Convite, ambiente ou perfil apagado não vale no aceite de convite, e o backend não lê nem altera perfil apagado.
- Convite apagado libera um novo para o mesmo e-mail; token e credencial apagados nunca são reaproveitados.
- Testes pelo catálogo do banco acusam tabela futura sem as colunas, os gatilhos ou o bloqueio, e chave estrangeira em cascata.
- Os testes de integração não apagam mais os usuários fictícios que têm perfil: usam pessoas novas a cada execução.
