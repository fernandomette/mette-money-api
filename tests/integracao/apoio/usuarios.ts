import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { inject } from 'vitest';

export interface UsuarioFicticio {
  id: string;
  email: string;
  senha: string;
}

// Cada cliente guarda a própria sessão só na memória, como se fosse um aparelho diferente.
function criarCliente(chave: string) {
  return createClient(inject('apiUrl'), chave, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Cliente igual ao do app: chave pública, sem nenhum privilégio. */
export const clienteDoApp = () => criarCliente(inject('chavePublica'));

/** Cliente do backend: ignora RLS. Só para preparar e limpar os testes, nunca para verificar acesso. */
const clienteDoBackend = () => criarCliente(inject('chaveSecreta'));

/** Arquivos como administrador. Só para criar e apagar a pasta que o teste tenta invadir. */
export const clienteDeArquivos = () => clienteDoBackend().storage;

/** Cria um usuário fictício já confirmado. Não usa cadastro público, que a especificação proíbe. */
export async function criarUsuarioFicticio(): Promise<UsuarioFicticio> {
  const email = `teste-${randomUUID()}@exemplo.test`;
  const senha = randomUUID();
  const { data, error } = await clienteDoBackend().auth.admin.createUser({
    email,
    password: senha,
    email_confirm: true,
  });
  if (error) throw error;
  return { id: data.user.id, email, senha };
}

/**
 * Só para usuário sem perfil. Quem tem perfil não é mais apagado (D35): esses testes usam pessoas novas
 * a cada execução e deixam as linhas no banco local.
 */
export async function apagarUsuarioFicticio(usuario: UsuarioFicticio) {
  const { error } = await clienteDoBackend().auth.admin.deleteUser(usuario.id);
  if (error) throw error;
}

/** Faz login como o app faria e devolve o cliente com a sessão aberta. */
export async function entrarComo(usuario: UsuarioFicticio) {
  const cliente = clienteDoApp();
  const { error } = await cliente.auth.signInWithPassword({
    email: usuario.email,
    password: usuario.senha,
  });
  if (error) throw error;
  return cliente;
}
