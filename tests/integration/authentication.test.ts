import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  deleteFixtureUser,
  appClient,
  createFixtureUser,
  signInAs,
  type FixtureUser,
} from './support/users';

// Cobre só o que já existe: login e porta de entrada da API. O isolamento entre ambientes
// (T01) entra aqui quando as tabelas de ambientes existirem (cards #2 a #5).
describe('autenticação na API local', () => {
  const users: FixtureUser[] = [];
  let ana: FixtureUser;
  let bruno: FixtureUser;

  beforeAll(async () => {
    ana = await createFixtureUser();
    users.push(ana);
    bruno = await createFixtureUser();
    users.push(bruno);
  });

  afterAll(async () => {
    for (const user of users) await deleteFixtureUser(user);
  });

  it('cada sessão é reconhecida pelo servidor como o próprio usuário', async () => {
    const anaSession = await signInAs(ana);
    const brunoSession = await signInAs(bruno);

    // getUser pergunta ao servidor quem é o dono do token; não lê da memória do cliente.
    expect((await anaSession.auth.getUser()).data.user?.id).toBe(ana.id);
    expect((await brunoSession.auth.getUser()).data.user?.id).toBe(bruno.id);
  });

  it('recusa senha errada', async () => {
    const { data, error } = await appClient().auth.signInWithPassword({
      email: ana.email,
      password: 'senha-errada',
    });

    expect(error?.code).toBe('invalid_credentials');
    expect(data.session).toBeNull();
  });

  it('recusa token adulterado', async () => {
    const session = await signInAs(ana);
    const token = (await session.auth.getSession()).data.session?.access_token ?? '';
    const [header, , signature] = token.split('.');
    // Mesma assinatura, mas com o conteúdo trocado para se passar por Bruno.
    const content = Buffer.from(
      JSON.stringify({ sub: bruno.id, role: 'authenticated', exp: 4_102_444_800 }),
    ).toString('base64url');

    const response = await callRest(`${header}.${content}.${signature}`);

    expect(response.status).toBe(401);
  });

  it('aceita o token verdadeiro na API REST', async () => {
    const session = await signInAs(ana);
    const token = (await session.auth.getSession()).data.session?.access_token ?? '';

    const response = await callRest(token);

    // A tabela não existe: chegar ao 404 prova que o token passou pela verificação.
    expect(response.status).toBe(404);
  });

  it('usuário comum não acessa as funções administrativas de login', async () => {
    const session = await signInAs(ana);

    const { data, error } = await session.auth.admin.listUsers();

    expect([401, 403]).toContain(error?.status);
    expect(data.users).toEqual([]);
  });
});

function callRest(token: string) {
  return fetch(`${inject('apiUrl')}/rest/v1/missing_table`, {
    headers: { apikey: inject('publishableKey'), Authorization: `Bearer ${token}` },
  });
}
