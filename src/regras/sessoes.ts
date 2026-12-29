import { AGORA, type Repositorio } from '../banco/repositorio.ts';

/** Encerra a liberação deste login. A linha fica, e linha encerrada não reabre. */
export const encerrarSessao = (repositorio: Repositorio, sessaoId: string) =>
  repositorio.alterar('deviceSessions', { revokedAt: AGORA }, { sessionId: sessaoId, revokedAt: null });
