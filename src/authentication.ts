import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { readConfig } from './config.ts';
import { ApiError } from './http/errors.ts';

/** Quem está agindo e em qual chamada. */
export interface Actor {
  /** `null` para quem abriu o convite e ainda não tem conta. */
  userId: string | null;
  /** `null` antes do primeiro login. */
  sessionId: string | null;
  /** E-mail em minúsculas, ou `null` se a pessoa ainda não o confirmou. */
  confirmedEmail: string | null;
  /** Gerado por `route`. Liga a resposta, o log e a auditoria no banco. */
  requestId: string;
}

/** Quem fez login. Só `identify` cria este valor, a partir do login conferido. */
export interface Identity extends Actor {
  userId: string;
  sessionId: string;
}

const TokenPayload = z.object({ sub: z.uuid(), session_id: z.uuid() });

/**
 * Descobre quem fez a chamada. Quem confere o token é o Supabase Auth: assinatura, validade e se a
 * sessão ainda existe. Conferir só a assinatura aceitaria o token de quem já saiu da conta.
 */
export async function identify(req: Request, requestId: string): Promise<Identity> {
  const token = readToken(req);
  const { data, error } = await loginService().getUser(token);
  if (error) throw isRejected(error.status) ? unauthenticated() : loginUnavailable();

  // O Supabase acabou de validar este token, então o conteúdo dele é confiável. Usuário e sessão
  // saem do mesmo lugar e são conferidos juntos (spec seção 3).
  const payload = TokenPayload.safeParse(readPayload(token));
  if (!payload.success || payload.data.sub !== data.user.id) throw unauthenticated();
  const { email, email_confirmed_at } = data.user;
  return {
    userId: payload.data.sub,
    sessionId: payload.data.session_id,
    confirmedEmail: (email_confirmed_at && email?.trim().toLowerCase()) || null,
    requestId,
  };
}

/** Encerra no Supabase Auth só o login deste token. Se ele já foi encerrado, não há o que fazer. */
export async function endLogin(req: Request) {
  const { error } = await loginService().admin.signOut(readToken(req), 'local');
  if (error && !isRejected(error.status)) throw loginUnavailable();
}

/**
 * Cria o login de quem foi convidado e devolve o id. É o único uso da chave secreta, e o único jeito de
 * criar conta: o cadastro público do Supabase fica desligado. Chame só depois de conferir o convite, porque
 * o e-mail já nasce confirmado.
 */
export async function createLogin(email: string, password: string): Promise<string> {
  const { SUPABASE_SECRET_KEY } = readConfig();
  const { data, error } = await loginService(SUPABASE_SECRET_KEY).admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error?.code === 'email_exists') {
    throw new ApiError(409, 'account_already_exists', 'Você já tem conta. Entre com a sua senha para aceitar.');
  }
  if (error?.code === 'weak_password') {
    throw new ApiError(422, 'weak_password', 'Escolha uma senha mais forte.');
  }
  if (error) throw loginUnavailable();
  return data.user.id;
}

function loginService(key = readConfig().SUPABASE_PUBLISHABLE_KEY) {
  return createClient(readConfig().SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

function readToken(req: Request) {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) throw unauthenticated();
  return token;
}

/** O serviço respondeu que o token não vale. Limite de chamadas (429) e falha dele não são isso. */
const isRejected = (status?: number) =>
  status !== undefined && status >= 400 && status < 500 && status !== 429;

/** Serviço de login fora do ar não é culpa do token: o app não deve desconectar a pessoa. */
const loginUnavailable = () =>
  new ApiError(503, 'login_unavailable', 'O serviço de login não respondeu.');

const unauthenticated = () => new ApiError(401, 'unauthenticated', 'Entre na sua conta de novo.');

const readPayload = (token: string): unknown =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
