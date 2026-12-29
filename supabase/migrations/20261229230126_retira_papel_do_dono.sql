-- Etapa 02, card #79: o proprietário do ambiente deixa de existir (decisão D36).
--
-- Gerado pelo Drizzle Kit a partir de `src/banco/tabelas.ts`. A coluna leva junto a chave
-- `workspaces_owner_e_proprietario`, que dependia dela.

ALTER TABLE "workspaces" DROP COLUMN "owner_role";
