import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { lerConfiguracao } from './config.ts';
import { ErroDaApi } from './http/erros.ts';

/** Quem está agindo e em qual chamada. Só `identificar` cria este valor, a partir do login conferido. */
export interface Identidade {
  usuarioId: string;
  sessaoId: string;
  /** E-mail em minúsculas, ou `null` se a pessoa ainda não o confirmou. */
  emailConfirmado: string | null;
  /** Gerado por `rota`. Liga a resposta, o log e a auditoria no banco. */
  requestId: string;
}

const DadosDoToken = z.object({ sub: z.uuid(), session_id: z.uuid() });

/**
 * Descobre quem fez a chamada. Quem confere o token é o Supabase Auth: assinatura, validade e se a
 * sessão ainda existe. Conferir só a assinatura aceitaria o token de quem já saiu da conta.
 */
export async function identificar(req: Request, requestId: string): Promise<Identidade> {
  const token = lerToken(req);
  const { data, error } = await servicoDeLogin().getUser(token);
  if (error) throw recusado(error.status) ? naoAutenticado() : loginIndisponivel();

  // O Supabase acabou de validar este token, então o conteúdo dele é confiável. Usuário e sessão
  // saem do mesmo lugar e são conferidos juntos (spec seção 3).
  const conteudo = DadosDoToken.safeParse(lerConteudo(token));
  if (!conteudo.success || conteudo.data.sub !== data.user.id) throw naoAutenticado();
  const { email, email_confirmed_at } = data.user;
  return {
    usuarioId: conteudo.data.sub,
    sessaoId: conteudo.data.session_id,
    emailConfirmado: (email_confirmed_at && email?.trim().toLowerCase()) || null,
    requestId,
  };
}

/** Encerra no Supabase Auth só o login deste token. Se ele já foi encerrado, não há o que fazer. */
export async function encerrarLogin(req: Request) {
  const { error } = await servicoDeLogin().admin.signOut(lerToken(req), 'local');
  if (error && !recusado(error.status)) throw loginIndisponivel();
}

function servicoDeLogin() {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = lerConfiguracao();
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

function lerToken(req: Request) {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) throw naoAutenticado();
  return token;
}

/** O serviço respondeu que o token não vale. Limite de chamadas (429) e falha dele não são isso. */
const recusado = (status?: number) =>
  status !== undefined && status >= 400 && status < 500 && status !== 429;

/** Serviço de login fora do ar não é culpa do token: o app não deve desconectar a pessoa. */
const loginIndisponivel = () =>
  new ErroDaApi(503, 'login_indisponivel', 'O serviço de login não respondeu.');

const naoAutenticado = () => new ErroDaApi(401, 'nao_autenticado', 'Entre na sua conta de novo.');

const lerConteudo = (token: string): unknown =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
