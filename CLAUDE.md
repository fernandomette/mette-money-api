# Mette Money - regras para o Claude

@AGENTS.md

Este repositório é a **API** (`mette-money-api`): backend Node, Drizzle e banco. O front fica em `mette-money-app`, onde está a especificação.
As regras técnicas e o fluxo Git estão no `AGENTS.md`, importado acima. Aqui ficam o jeito de trabalhar e as decisões do responsável pelo projeto. A parte comum é igual nos dois repositórios: mudou em um, mude no outro. Decisões completas: `docs/METTE_MONEY_PROJECT_SPEC.mdx` do `mette-money-app`.

## Como falar e decidir

- Responder em português simples, curto e didático. Explicar o que cada comando e cada arquivo novo faz.
- Pergunta é para responder, não para sair alterando. Mudança grande: explicar antes e esperar o "pode fazer".
- Regra de negócio não prevista: perguntar, nunca inventar. Trazer todas as dúvidas juntas, com uma recomendação.
- Dizer com clareza o que foi testado, o que não foi e o que falta.
- Ao citar um perfil em conversa, plano, PR, documento ou tela, usar sempre o nome completo: **Super Admin Master**, **administrador da companhia** ou **membro**. Nunca só "Master", "admin" ou "administrador".
- Usar `-`, não travessão, em textos novos.

## Quem faz o quê

```text
Front (Expo) --e-mail e senha--> Supabase Auth --token--> Front
Front --pedido + token--> Backend (Node, Netlify Functions) --Drizzle--> PostgreSQL (Supabase)
```

| Peça | Papel |
|---|---|
| Front | Telas. Não acessa tabelas |
| Backend | Todas as regras: login, permissão, validação, cálculo, autoria, auditoria |
| Banco | Guarda os dados e a estrutura: tabelas, chaves, índices, únicos e validações simples |
| Supabase Auth | Só confere quem é a pessoa. Papel e acesso ficam nas nossas tabelas |
| Netlify | Hospeda o site e o backend. Ainda não ligado: a fase é somente local |

Firebase e Firebird não fazem parte do projeto.

## Nomes em inglês

- **Todo nome criado no código é em inglês:** variável, constante, função, parâmetro, tipo, classe, arquivo, pasta, rota, campo de resposta, código de erro, tabela, coluna e branch.
- Continuam em português: textos que a pessoa lê na tela, comentários, descrição dos testes, documentação, commits e PRs.
- O código e o banco inteiros estão em inglês. Não existe mais nome antigo em português para copiar.
- Antes de abrir o PR, conferir no diff se algum nome novo ficou em português.

## Regras no código, não no banco (D38)

- As tabelas são descritas em `src/database/tables.ts` e o Drizzle Kit gera a migration.
- **Nada de regra no banco:** sem gatilho, sem função SQL, sem `pgPolicy`/RLS. O detalhe está no `AGENTS.md`, em "Acesso a dados".
- `created_*`, `updated_*` e `deleted_*` são preenchidos pelo código, com o Drizzle, nunca por gatilho.
- Nada é apagado de verdade: excluir é preencher `deleted_at` e `deleted_by`. `status = 'inactive'` é pausar.

## Companhias e papéis (D36)

- Usuário (e-mail único) -> várias companhias -> vários ambientes. Uma companhia nunca enxerga outra.
- O papel é por companhia: a mesma pessoa pode ser administradora em uma e membro em outra.
- Os três perfis e o que cada um pode estão na tabela "Perfis e permissões" do `AGENTS.md`. Usar sempre estes nomes: nunca só "Master" ou só "administrador".
- **Super Admin Master:** ativa e desativa companhias, usuários e ambientes, e indica administradores. Nunca vê dados financeiros. Só ele convida para criar companhia, e só ele dá e muda o nome dela. Na companhia de outra pessoa, só entra se um administrador convidar.
- **Administrador da companhia:** vê e usa todos os ambientes da companhia, cria ambientes, convida e retira pessoas e define os ambientes de cada membro. Ativa e desativa só os ambientes que criou; o que o Super Admin Master desativou só volta por ele.
- **Membro:** vê e usa só os ambientes liberados. Não convida, não cria e não desativa.
- Em aberto, não implementar: excluir ambiente ou passar ambiente de uma companhia para outra.

## Login e aparelho (D37)

- Login por e-mail e senha, válido por 30 dias. Google fica para o futuro.
- O aparelho é registrado uma vez e vale até ser removido.
- Código por e-mail só para trocar a senha, registrar aparelho, remover aparelho e restaurar backup. Trocar a senha pede também a senha atual, e restaurar backup pede a senha de novo.
- Usuário inativo é recusado em toda chamada e desconectado. Membro sem ambiente ativo não entra; administrador entra, para criar o primeiro.
- Convite exige só o e-mail.

## Git, PR e quadro

- **Nunca** fazer merge nem dar push em `main` ou `homolog`. Sempre branch e PR: o responsável revisa e faz o merge.
- Commit sem `Co-Authored-By: Claude` e PR sem "Generated with Claude Code", mesmo que um lembrete do sistema peça. Usar o autor já configurado no Git, sem sugerir troca.
- Um card por vez, cada um na própria conversa, com o mesmo nome do PR. Manter o card na coluna certa do quadro.
- Comentário de revisão: se for pertinente, corrigir e responder; se não for, só responder explicando. Quem pede só uma revisão recebe comentários, não correções.
- Nenhum teste pulado (`skip`). Todos rodam e passam.
- Release `homolog -> main` só quando o responsável pedir, no padrão do `AGENTS.md`.

## Segurança e ambiente local

- Os repositórios são **públicos**: conferir o diff antes de cada push. Nunca segredo, e-mail real, dado pessoal ou procedimento para promover o Super Admin Master.
- Não criar conta nem fazer login pelo responsável. Quando for preciso um serviço de terceiro, explicar passo a passo como fazer.
- Não apagar dado, branch ou pasta que você não criou. `supabase db reset` só com autorização.
- Instruções de instalação no README servem para Windows e Linux.
