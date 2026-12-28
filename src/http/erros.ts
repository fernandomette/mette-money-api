import type { z } from 'zod';

/** Erro que pode ser mostrado a quem chamou. Qualquer outro vira um 500 genérico. */
export class ErroDaApi extends Error {
  readonly status: number;
  readonly codigo: string;

  constructor(status: number, codigo: string, mensagem: string) {
    super(mensagem);
    this.name = 'ErroDaApi';
    this.status = status;
    this.codigo = codigo;
  }
}

/** Confere a entrada com Zod. Fora do formato, responde 422 sem repetir o que foi enviado. */
export function validar<T extends z.ZodType>(formato: T, entrada: unknown): z.output<T> {
  const resultado = formato.safeParse(entrada);
  if (!resultado.success) {
    throw new ErroDaApi(422, 'entrada_invalida', 'Os dados enviados não são válidos.');
  }
  return resultado.data;
}
