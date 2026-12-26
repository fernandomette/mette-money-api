### Etapa 02 — Perfis, status global e `is_admin` protegido (26/12/2026)

- Tabela `profiles`: usuário, nome e status global (`ativo` ou `inativo`). Usuário com perfil não pode ser apagado, só inativado, para preservar o histórico.
- `is_admin` fica em `private.user_privileges`, fora da API e com valor inicial `false`. Só muda por acesso administrativo ao banco (D29).
- Acesso negado por padrão nas duas tabelas: nenhum papel da API tem permissão, nem o do backend, e o RLS está ligado sem políticas. A leitura do próprio perfil será liberada com a verificação de dispositivo.
- Testes do T02 no banco e pela API local: usuário comum não se promove, não lê perfis e não muda o próprio status.
