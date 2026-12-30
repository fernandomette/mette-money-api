import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createLocalServer } from '../../scripts/local-server.ts';
import { createLogin, type Identity } from '../../src/authentication.ts';
import { generateToken } from '../../src/tokens.ts';
import { approveSession, connectToDatabase, createCompany, createWorkspace } from './support/database';
import { appClient, createFixtureUser, signInAs, type FixtureUser } from './support/users';

/** O formato é conferido em cada `expect`. */
const json = async (response: Response): Promise<any> => response.json();

// Card #6, como o app fará: convite por e-mail, cadastro, login e chamadas HTTP com o token.
describe('cadastro por convite, pelas rotas', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let server: Awaited<ReturnType<typeof createLocalServer>>;
  let url: string;
  let anasToken: string;
  let ana: FixtureUser;
  let companyId: string;
  let workspaceId: string;
  const password = 'Senha-Fict1cia';

  const call = async (path: string, body?: object, login?: string) => {
    const response = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: login ? { authorization: `Bearer ${login}` } : {},
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await json(response) };
  };
  const login = async (user: { email: string; password: string }) => {
    const client = await signInAs(user as FixtureUser);
    const { data } = await client.auth.getSession();
    return data.session!.access_token;
  };
  /** Login já aprovado em um aparelho, como os cards #8 e #9 farão. */
  const approvedLogin = async (user: FixtureUser) => {
    const token = await login(user);
    const { session_id } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    await approveSession(admin, user.id, session_id);
    return token;
  };
  const newEmail = () => `test-${randomUUID()}@exemplo.test`;
  /** Lê o link na caixa de e-mail local, como a pessoa faria. */
  const tokenFromEmail = async (email: string) => {
    const mailpit = inject('mailpitUrl');
    const found = await json(await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`));
    expect(found.messages).toHaveLength(1);
    const message = await json(await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`));
    return /http:\/\/localhost:8081\/invite#token=([0-9a-f]{64})\s/.exec(message.Text)![1];
  };
  const invite = async (email: string) => {
    const response = await call(
      '/api/invitations',
      { companyId, email, role: 'member', workspaceIds: [workspaceId] },
      anasToken,
    );
    expect(response.status).toBe(200);
    // O administrador não recebe o link.
    expect(Object.keys(response.body)).toEqual(['id']);
    return tokenFromEmail(email.toLowerCase().trim());
  };
  const loginExists = async (email: string) =>
    (await admin`select 1 from auth.users where email = ${email}`).length > 0;

  beforeAll(async () => {
    admin = connectToDatabase();
    server = await createLocalServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ana = await createFixtureUser();
    await admin`insert into public.profiles (auth_user_id, name, email) values (${ana.id}, 'Ana Fictícia', ${ana.email})`;
    companyId = await createCompany(admin, [[{ userId: ana.id } as Identity, 'company_admin']]);
    workspaceId = await createWorkspace(admin, companyId, { userId: ana.id } as Identity);
    anasToken = await approvedLogin(ana);
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await admin.end();
  });

  it('o cadastro público do Supabase está desligado', async () => {
    const email = newEmail();
    const { error } = await appClient().auth.signUp({ email, password });

    expect(error?.code).toBe('signup_disabled');
    expect(await loginExists(email)).toBe(false);
  });

  it('do convite ao login: cria a conta com o e-mail convidado, uma vez só', async () => {
    const typed = ` Test-${randomUUID()}@Exemplo.test `;
    const email = typed.trim().toLowerCase();
    const token = await invite(typed);

    expect(await call('/api/invitations/lookup', { token })).toMatchObject({
      status: 200,
      body: { invitation: { email, companyName: 'Família Fictícia', role: 'member', hasAccount: false } },
    });
    expect(await call('/api/sign-up', { token, name: ' Nova Fictícia ', password })).toEqual({
      status: 200,
      body: { companyId },
    });

    const newcomer = await login({ email, password });
    expect((await call('/api/me', undefined, newcomer)).body.user.profile).toEqual({
      name: 'Nova Fictícia',
      status: 'active',
    });
    const { body } = await call(`/api/company-users?companyId=${companyId}`, undefined, anasToken);
    expect(body.people).toContainEqual(
      expect.objectContaining({
        email,
        role: 'member',
        workspaces: [{ id: workspaceId, name: 'Casa Fictícia', status: 'active' }],
      }),
    );
    for (const path of ['/api/sign-up', '/api/invitations/lookup']) {
      const again = path === '/api/sign-up' ? { token, name: 'Outra', password } : { token };
      expect(await call(path, again)).toMatchObject({ status: 404, body: { error: { code: 'invalid_invitation' } } });
    }
  });

  it('sem convite válido não há cadastro', async () => {
    const before = await admin`select count(*)::int from auth.users`;
    const token = generateToken();

    expect(await call('/api/sign-up', { token, name: 'X', password })).toMatchObject({
      status: 404,
      body: { error: { code: 'invalid_invitation' } },
    });
    // Mandar o e-mail não muda nada: ele só vem do convite.
    expect((await call('/api/sign-up', { token, name: 'X', password, email: newEmail() })).status).toBe(422);
    const [{ count }] = await admin`select count(*)::int from auth.users`;
    expect(count).toBe(before[0].count);
  });

  it('senha fora da regra é recusada pelo backend e pelo Supabase, sem gastar o convite', async () => {
    const email = newEmail();
    const token = await invite(email);
    const weak = ['Curta-1', 'semmaiuscula-1', 'SEMMINUSCULA-1', 'Sem-Numero', 'SemEspecial1', `Aa1!${'x'.repeat(69)}`];

    for (const attempt of weak) {
      expect((await call('/api/sign-up', { token, name: 'X', password: attempt })).status, attempt).toBe(422);
    }
    for (const attempt of weak.slice(0, 5)) {
      await expect(createLogin(newEmail(), attempt), attempt).rejects.toMatchObject({ code: 'weak_password' });
    }
    expect(await loginExists(email)).toBe(false);
    expect((await call('/api/sign-up', { token, name: 'X', password })).status).toBe(200);
  });

  it('nome com caractere de controle é recusado antes de criar o login', async () => {
    const email = newEmail();
    const token = await invite(email);

    for (const name of ['Ana\u0000', 'Ana\nFictícia']) {
      expect((await call('/api/sign-up', { token, name, password })).status, JSON.stringify(name)).toBe(422);
    }
    expect(await loginExists(email)).toBe(false);
  });

  it('dois cadastros ao mesmo tempo criam uma conta e um vínculo', async () => {
    const email = newEmail();
    const token = await invite(email);
    const body = { token, name: 'Dupla Fictícia', password };

    const results = await Promise.all([call('/api/sign-up', body), call('/api/sign-up', body)]);

    expect(results.filter(({ status }) => status === 200)).toHaveLength(1);
    const rows = await admin`select m.role from public.company_members m join auth.users u on u.id = m.user_id
                             where u.email = ${email}`;
    expect([...rows]).toEqual([{ role: 'member' }]);
  });

  it('quem já tem conta aceita com login; o cadastro manda entrar', async () => {
    const person = await createFixtureUser();
    await admin`insert into public.profiles (auth_user_id, name, email) values (${person.id}, 'Já Tem', ${person.email})`;
    const token = await invite(person.email);

    expect((await call('/api/invitations/lookup', { token })).body.invitation.hasAccount).toBe(true);
    expect(await call('/api/sign-up', { token, name: 'X', password })).toMatchObject({
      status: 409,
      body: { error: { code: 'account_already_exists' } },
    });
    expect((await call('/api/invitations/accept', { token })).status).toBe(401);
    expect(await call('/api/invitations/accept', { token }, await login(person))).toEqual({
      status: 200,
      body: { companyId },
    });
  });

  // O login fica fora da transação: aqui ele existe, mas o aceite não chegou a acontecer.
  it('cadastro interrompido termina entrando com a senha e aceitando', async () => {
    const email = newEmail();
    const token = await invite(email);
    await createLogin(email, password);
    const interrupted = await login({ email, password });

    expect((await call('/api/me', undefined, interrupted)).body.user.profile).toBeNull();
    expect(await call('/api/invitations/accept', { token }, interrupted)).toMatchObject({
      status: 422,
      body: { error: { code: 'name_required' } },
    });
    expect((await call('/api/invitations/accept', { token, name: 'Voltou Fictícia' }, interrupted)).status).toBe(200);
    expect((await call('/api/me', undefined, interrupted)).body.user.profile.name).toBe('Voltou Fictícia');
  });

  it('Super Admin Master convida, a pessoa cria a companhia e o primeiro ambiente', async () => {
    const mia = await createFixtureUser();
    await admin`insert into public.profiles (auth_user_id, name) values (${mia.id}, 'Mia Fictícia')`;
    await admin`insert into private.user_privileges (auth_user_id, is_master) values (${mia.id}, true)`;
    const email = newEmail();
    const grant = { email, companyName: 'Companhia Nova' };
    expect((await call('/api/master/invitations', grant, anasToken)).status).toBe(403);
    expect((await call('/api/master/invitations', grant, await approvedLogin(mia))).status).toBe(200);

    const token = await tokenFromEmail(email);
    const created = await call('/api/sign-up', { token, name: 'Dona Fictícia', password });
    expect(created.status).toBe(200);

    const [{ id }] = await admin`select id from auth.users where email = ${email}`;
    const owner = await approvedLogin({ id, email, password });
    const workspace = { companyId: created.body.companyId, name: 'Primeiro', timezone: 'America/Sao_Paulo' };
    expect((await call('/api/workspaces', workspace, owner)).status).toBe(200);
    // O segundo existe, mas está fora do formato que o banco aceita.
    for (const timezone of ['America/Lugar_Nenhum', 'Etc/GMT+3']) {
      expect((await call('/api/workspaces', { ...workspace, timezone }, owner)).status, timezone).toBe(422);
    }
    expect((await call('/api/workspaces', { ...workspace, companyId }, owner)).status).toBe(404);
  });

  it('rotas do administrador exigem login, e o corpo inválido responde 422', async () => {
    const paths = ['/api/invitations', '/api/invitations/revoke', '/api/master/invitations', '/api/workspaces'];
    for (const path of paths) {
      expect((await call(path, {})).status, path).toBe(401);
      expect((await call(path, {}, anasToken)).status, path).toBe(422);
    }
    expect((await call(`/api/company-users?companyId=${companyId}`)).status).toBe(401);
    const malformed = await fetch(`${url}/api/sign-up`, { method: 'POST', body: '{' });
    expect(malformed.status).toBe(422);
  });

  it('o administrador cancela pela rota', async () => {
    const email = newEmail();
    const token = await invite(email);
    const { body } = await call(`/api/company-users?companyId=${companyId}`, undefined, anasToken);
    const { id } = body.invitations.find((invitation: { email: string }) => invitation.email === email);

    expect((await call('/api/invitations/revoke', { companyId, invitationId: id }, anasToken)).status).toBe(200);
    expect((await call('/api/sign-up', { token, name: 'X', password })).status).toBe(404);
    expect(await loginExists(email)).toBe(false);
  });
});
