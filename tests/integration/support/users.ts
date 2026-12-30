import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { inject } from 'vitest';

export interface FixtureUser {
  id: string;
  email: string;
  password: string;
}

// Cada cliente guarda a própria sessão só na memória, como se fosse um aparelho diferente.
function createTestClient(key: string) {
  return createClient(inject('apiUrl'), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Cliente igual ao do app: chave pública, sem nenhum privilégio. */
export const appClient = () => createTestClient(inject('publishableKey'));

/** Cliente do backend: ignora RLS. Só para preparar e limpar os testes, nunca para verificar acesso. */
const backendClient = () => createTestClient(inject('secretKey'));

/** Arquivos como administrador. Só para criar e apagar a pasta que o teste tenta invadir. */
export const filesClient = () => backendClient().storage;

/** Cria um usuário fictício já confirmado. Não usa cadastro público, que a especificação proíbe. */
export async function createFixtureUser(): Promise<FixtureUser> {
  const email = `test-${randomUUID()}@exemplo.test`;
  // O sorteio dá minúsculas e números; o começo completa a regra da senha.
  const password = `Aa1!${randomUUID()}`;
  const { data, error } = await backendClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  return { id: data.user.id, email, password };
}

/**
 * Só para usuário sem perfil. Quem tem perfil não é mais apagado (D35): esses testes usam pessoas novas
 * a cada execução e deixam as linhas no banco local.
 */
export async function deleteFixtureUser(user: FixtureUser) {
  const { error } = await backendClient().auth.admin.deleteUser(user.id);
  if (error) throw error;
}

/** Faz login como o app faria e devolve o cliente com a sessão aberta. */
export async function signInAs(user: FixtureUser) {
  const client = appClient();
  const { error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error) throw error;
  return client;
}
