import { z } from 'zod';
import { validate } from './errors.ts';

// Formatos de entrada usados por mais de uma rota.

/** Lê e confere o corpo da chamada. JSON malformado responde 422, como qualquer entrada inválida. */
export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.output<T>> {
  const body: unknown = await req.json().catch(() => undefined);
  return validate(schema, body);
}

/** Sempre em minúsculas, como o banco exige. */
export const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Nome de pessoa, companhia ou ambiente. Sem caractere de controle: o banco não guarda o nulo. */
export const Name = z.string().trim().min(1).max(120).regex(/^\P{Cc}+$/u);

/** Ambientes escolhidos em uma lista. Em minúsculas, como o banco devolve. */
export const WorkspaceIds = z.array(z.uuid().toLowerCase()).max(100);

/** O formato de `generateToken`. */
export const Token = z.string().regex(/^[0-9a-f]{64}$/);

/** Os símbolos que o Supabase Auth aceita como caractere especial. */
const SYMBOL = /[!@#$%^&*()_+\-=[\]{};'\\:"|<>?,./`~]/;

/**
 * Senha nova: mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial. O mesmo que
 * `supabase/config.jsonc` exige. O máximo é do Supabase, em bytes: letra com acento conta mais de um.
 */
export const NewPassword = z
  .string()
  .min(8)
  .regex(/[A-Z]/)
  .regex(/[a-z]/)
  .regex(/[0-9]/)
  .regex(SYMBOL)
  .refine((password) => Buffer.byteLength(password) <= 72);
