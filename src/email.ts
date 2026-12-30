import { readConfig } from './config.ts';
import { ApiError } from './http/errors.ts';

export interface InvitationEmail {
  to: string;
  /** Só existe aqui e no link: o banco guarda o hash, e a resposta da API não o mostra. */
  token: string;
  companyName: string;
  type: 'join_company' | 'create_company';
}

/**
 * Entrega o convite na caixa de e-mail local (Mailpit). O envio real entra na Etapa 10.
 *
 * O token vai depois do `#`: o navegador não manda essa parte ao servidor, então ela não aparece em log.
 */
export async function sendInvitationEmail({ to, token, companyName, type }: InvitationEmail) {
  const { APP_URL, MAILPIT_URL } = readConfig();
  const link = new URL(`/invite#token=${token}`, APP_URL).href;
  const purpose =
    type === 'join_company'
      ? `Você foi convidado para participar da companhia "${companyName}" no Mette Money.`
      : `Você foi convidado para criar a companhia "${companyName}" no Mette Money.`;
  try {
    const response = await fetch(new URL('/api/v1/send', MAILPIT_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        From: { Name: 'Mette Money', Email: 'convites@exemplo.test' },
        To: [{ Email: to }],
        Subject: 'Convite para o Mette Money',
        Text: `${purpose}\n\nAbra o link para aceitar:\n${link}\n\nO convite vale por 7 dias e só pode ser usado uma vez.`,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`O Mailpit respondeu ${response.status}.`);
  } catch {
    // O erro original não segue: poderia levar o link para o log.
    throw new ApiError(503, 'email_unavailable', 'Não foi possível enviar o e-mail. Tente de novo.');
  }
}
