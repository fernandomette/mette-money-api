import { z } from 'zod';
import { identify } from '../../src/authentication.ts';
import { inCompany } from '../../src/database/repository.ts';
import { Name, readBody } from '../../src/http/input.ts';
import { route } from '../../src/http/route.ts';
import { createWorkspace } from '../../src/rules/workspaces.ts';

/** Nome como America/Sao_Paulo. O banco confere de novo. */
const isTimezone = (name: string) => {
  try {
    return name.includes('/') && Boolean(new Intl.DateTimeFormat('pt-BR', { timeZone: name }));
  } catch {
    // `Intl` avisa que não conhece o fuso lançando erro: aqui, isso é a resposta "não".
    return false;
  }
};

const Body = z.strictObject({
  companyId: z.uuid(),
  name: Name,
  baseCurrency: z.enum(['BRL', 'USD', 'EUR']).optional(),
  timezone: z.string().refine(isTimezone).optional(),
});

/** POST /api/workspaces: o administrador cria um ambiente na companhia dele, inclusive o primeiro. */
export default route('POST', async (req, requestId) => {
  const identity = await identify(req, requestId);
  const { companyId, ...workspace } = await readBody(req, Body);
  const id = await inCompany(identity, companyId, (repository) => createWorkspace(repository, workspace));
  return { id };
});

export const config = { path: '/api/workspaces' };
