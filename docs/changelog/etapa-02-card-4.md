### Etapa 02 — Dispositivos, desafios e eventos de segurança (26/12/2026)

- Quatro tabelas no schema `private`, fora da API: `user_devices` (navegadores aprovados), `device_sessions` (sessões de login liberadas), `security_challenges` (códigos enviados por e-mail) e `security_events` (histórico de segurança).
- A credencial do navegador é aleatória e só o hash é guardado. O código por e-mail também só entra como hash.
- O banco recusa liberar uma sessão com o dispositivo de outra pessoa. A liberação vale até 30 dias e some quando a pessoa sai da conta.
- O histórico só aceita inclusão: alterar, apagar ou truncar é recusado, até para o administrador do banco. Ele não tem campo de texto livre, para não haver onde escrever código, token ou senha.
- Acesso negado por padrão nas quatro tabelas, como nos cards anteriores. Nenhum fluxo as usa ainda: o envio do código é o card #8 e a conferência da sessão é o card #9.
