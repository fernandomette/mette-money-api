import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { lerConfiguracao } from './config.ts';
import { ErroDaApi } from './http/erros.ts';

/** Quem está agindo e em qual chamada. Só `identificar` cria este valor, a partir do login conferido. */
export interface Identidade {
  usuarioId: string;
  sessaoId: string;
  /** Gerado por `rota`. Liga a resposta, o log e a auditoria no banco. */
  requestId: string;
}

const DadosDoToken = z.object({ sub: z.uuid(), session_id: z.uuid() });

/**
 * Descobre quem fez a chamada. Quem confere o token é o Supabase Auth: assinatura, validade e se a
 * sessão ainda existe. Conferir só a assinatura aceitaria o token de quem já saiu da conta.
 */
export async function identificar(req: Request, requestId: string): Promise<Identidade> {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) throw naoAutenticado();

  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = lerConfiguracao();
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error) {
    const recusado = error.status !== undefined && error.status >= 400 && error.status < 500;
    // Serviço de login fora do ar não é culpa do token: o app não deve desconectar a pessoa.
    if (!recusado || error.status === 429) {
      throw new ErroDaApi(503, 'login_indisponivel', 'O serviço de login não respondeu.');
    }
    throw naoAutenticado();
  }

  // O Supabase acabou de validar este token, então o conteúdo dele é confiável. Usuário e sessão
  // saem do mesmo lugar e são conferidos juntos (spec seção 3).
  const conteudo = DadosDoToken.safeParse(lerConteudo(token));
  if (!conteudo.success || conteudo.data.sub !== data.user.id) throw naoAutenticado();
  return { usuarioId: conteudo.data.sub, sessaoId: conteudo.data.session_id, requestId };
}

const naoAutenticado = () => new ErroDaApi(401, 'nao_autenticado', 'Entre na sua conta de novo.');

const lerConteudo = (token: string): unknown =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
