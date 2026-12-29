### Etapa 02 - Companhias e papéis por companhia (29/12/2026)

- Companhia acima do ambiente: cada pessoa participa de várias, e uma nunca enxerga outra (D36).
- O papel passa a ser da companhia: administrador usa todos os ambientes dela; membro, só os liberados. O papel de proprietário do ambiente deixa de existir.
- Administrador cria ambientes, ativa e desativa só os que criou, e pausa ou retira pessoas, inclusive outro administrador, mas não a si mesmo. Sem administrador, os membros continuam nos ambientes liberados.
- Ambiente desativado pelo Master só volta pelo Master. Companhia inativa bloqueia todos os ambientes dela na chamada seguinte.
- Master não lê dados de companhia alheia nem entra nela, com qualquer papel, sem convite de um administrador.
- Convite só vale enquanto quem convidou for administrador da companhia, além do prazo de 7 dias.
- Tudo isso é regra em TypeScript (`src/regras` e `src/banco/acesso.ts`), sem gatilho, função SQL nem RLS (D38). Ainda não há rota para elas.
- Não há conversão de dados antigos: banco local com ambientes de antes precisa ser recriado. `owner_id` e o papel antigo do vínculo ficam sem uso.
- O convite atual continua funcionando e passa a criar também o vínculo com a companhia; o card #6 o substitui.
