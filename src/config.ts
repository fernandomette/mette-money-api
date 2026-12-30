import { z } from 'zod';

/**
 * Usuário do endereço do banco. No Supabase remoto, o pooler acrescenta o projeto depois de um
 * ponto (`app_backend.projeto`).
 */
const connectionRole = (url: string) => new URL(url).username.split('.')[0];

const schema = z.object({
  // Qualquer outro usuário teria mais permissões do que o necessário, então o backend nem liga (D33).
  DATABASE_URL: z
    .url({ protocol: /^postgres(ql)?$/, hostname: /.+/ })
    .refine((url) => connectionRole(url) === 'app_backend', 'use o usuário app_backend'),
  SUPABASE_URL: z.url({ protocol: /^https?$/, hostname: /.+/ }),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  // Controla todas as contas de login. Só `createLogin` a usa.
  SUPABASE_SECRET_KEY: z.string().min(1),
  // Caixa de e-mail de teste. O envio real entra na Etapa 10.
  MAILPIT_URL: z.url({ protocol: /^http$/, hostname: /^(127\.0\.0\.1|localhost)$/ }),
  // Endereço do app, para montar o link do convite.
  APP_URL: z.url({ protocol: /^https?$/, hostname: /.+/ }),
});

/** Lê e confere as variáveis de ambiente. O erro diz quais estão erradas, nunca o valor delas. */
export function readConfig(environment: NodeJS.ProcessEnv = process.env) {
  const result = schema.safeParse(environment);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Configuração ausente ou inválida: ${names.join(', ')}. Veja o .env.example.`);
  }
  return result.data;
}
