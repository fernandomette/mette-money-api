### Etapa 02 - Companhias e papéis por companhia (29/12/2026)

- Companhia acima do ambiente: cada pessoa participa de várias, e uma nunca enxerga outra (D36).
- O papel passa a ser da companhia: administrador usa todos os ambientes dela; membro, só os liberados. O papel de proprietário do ambiente deixa de existir.
- Administrador cria ambientes, ativa e desativa só os que criou e retira pessoas da companhia, inclusive outro administrador e o último. Sem administrador, os membros continuam nos ambientes liberados.
- Ambiente desativado pelo Master só volta pelo Master. O banco guarda quem desativou, e o valor enviado no comando é ignorado.
- Companhia inativa bloqueia todos os ambientes dela na chamada seguinte.
- Master não lê dados financeiros de companhia alheia nem entra nela, com qualquer papel, sem convite de um administrador.
- Ambientes que já existiam ganharam uma companhia cada um; proprietários e admins viraram administradores dela. `owner_id` e o papel antigo do vínculo ficam sem uso, como histórico.
- O convite atual continua funcionando e passa a criar também o vínculo com a companhia; o card #6 o substitui.
