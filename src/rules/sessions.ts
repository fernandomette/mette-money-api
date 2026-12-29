import { NOW, type Repository } from '../database/repository.ts';

/** Encerra a liberação deste login. A linha fica, e linha encerrada não reabre. */
export const endSession = (repository: Repository, sessionId: string) =>
  repository.update('deviceSessions', { revokedAt: NOW }, { sessionId, revokedAt: null });
