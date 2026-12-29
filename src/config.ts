import { z } from 'zod';

/**
 * Usuário do endereço do banco. No Supabase remoto, o pooler acrescenta o projeto depois de um
 * ponto (`app_backend.projeto`).
 */
const papelDaConexao = (url: string) => new URL(url).username.split('.')[0];

const formato = z.object({
  // Qualquer outro usuário teria mais permissões do que o necessário, então o backend nem liga (D33).
  DATABASE_URL: z
    .url({ protocol: /^postgres(ql)?$/, hostname: /.+/ })
    .refine((url) => papelDaConexao(url) === 'app_backend', 'use o usuário app_backend'),
  SUPABASE_URL: z.url({ protocol: /^https?$/, hostname: /.+/ }),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

/** Lê e confere as variáveis de ambiente. O erro diz quais estão erradas, nunca o valor delas. */
export function lerConfiguracao(ambiente: NodeJS.ProcessEnv = process.env) {
  const resultado = formato.safeParse(ambiente);
  if (!resultado.success) {
    const nomes = [...new Set(resultado.error.issues.map((problema) => problema.path.join('.')))];
    throw new Error(`Configuração ausente ou inválida: ${nomes.join(', ')}. Veja o .env.example.`);
  }
  return resultado.data;
}
