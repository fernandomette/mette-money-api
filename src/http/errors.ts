import type { z } from 'zod';

/** Erro que pode ser mostrado a quem chamou. Qualquer outro vira um 500 genérico. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Confere a entrada com Zod. Fora do formato, responde 422 sem repetir o que foi enviado. */
export function validate<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ApiError(422, 'invalid_input', 'Os dados enviados não são válidos.');
  }
  return result.data;
}
