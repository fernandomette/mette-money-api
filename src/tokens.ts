import { createHash, randomBytes } from 'node:crypto';

/** Token enviado à pessoa: 32 bytes aleatórios. O banco guarda só o hash, nunca este texto. */
export const generateToken = () => randomBytes(32).toString('hex');

/** SHA-256 simples basta porque o token é longo e aleatório; código curto ou senha exigem hash lento. */
export const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest();
