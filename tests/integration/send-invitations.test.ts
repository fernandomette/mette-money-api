import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Identity } from '../../src/authentication.ts';
import { type Database, createDatabase } from '../../src/database/connection.ts';
import { asMaster, asUser, guestOfInvitation, inCompany } from '../../src/database/repository.ts';
import type { InvitationEmail } from '../../src/email.ts';
import { listCompanyUsers } from '../../src/rules/company-users.ts';
import {
  acceptInvitation,
  inviteToCompany,
  inviteToCreateCompany,
  openInvitation,
  revokeInvitation,
} from '../../src/rules/invitations.ts';
import { changeCompanyMemberStatus } from '../../src/rules/members.ts';
import { hashToken } from '../../src/tokens.ts';
import { connectToDatabase, createCompany, createPerson, createWorkspace, waitForLock } from './support/database';

// Card #6: quem convida, para onde, e o que acontece com o convite até o aceite.
describe('enviar convites', () => {
  let admin: ReturnType<typeof connectToDatabase>;
  let database: Database;
  let ana: Identity;
  let bruno: Identity;
  let caio: Identity;
  let mia: Identity;
  /** Companhia da Ana, com o Caio de membro. Nova a cada teste. */
  let family: string;
  let house: string;
  let trips: string;
  /** Companhia do Bruno. */
  let other: string;
  let retreat: string;
  let sent: InvitationEmail[];

  beforeAll(async () => {
    admin = connectToDatabase();
    database = createDatabase(inject('backendUrl'), { max: 3 });
    [ana, bruno, caio, mia] = await Promise.all(Array.from({ length: 4 }, () => createPerson(admin)));
    await admin`insert into private.user_privileges (auth_user_id, is_master) values (${mia.userId}, true)`;
  });

  beforeEach(async () => {
    sent = [];
    family = await createCompany(admin, [[ana, 'company_admin'], [caio, 'member']]);
    house = await createWorkspace(admin, family, ana, [caio]);
    trips = await createWorkspace(admin, family, ana, [], 'Viagens Fictícias');
    other = await createCompany(admin, [[bruno, 'company_admin']]);
    retreat = await createWorkspace(admin, other, bruno, [], 'Sítio Fictício');
  });

  afterAll(async () => {
    await database.$client.end();
    await admin.end();
  });

  const newEmail = () => `test-${randomUUID()}@exemplo.test`;
  const send = async (email: InvitationEmail) => {
    sent.push(email);
  };
  const invite = (
    actor: Identity,
    company: string,
    email: string,
    { role = 'member', workspaceIds = [house] }: { role?: 'member' | 'company_admin'; workspaceIds?: string[] } = {},
    sender = send,
  ) => inCompany(actor, company, (r) => inviteToCompany(r, { email, role, workspaceIds }, sender), database);
  const list = (actor: Identity, company: string) => inCompany(actor, company, listCompanyUsers, database);
  const statuses = async (email: string) =>
    (await admin`select status from private.company_invitations where email = ${email} order by created_at`).map(
      ({ status }) => status,
    );
  /** Abre o link sem login, como a tela do convite. */
  const open = async (token: string) => {
    const guest = await guestOfInvitation(hashToken(token), randomUUID(), database);
    return guest && asUser(guest, (r) => openInvitation(r, token), { writeWithoutDevice: true, connection: database });
  };
  const accept = (person: Identity, token: string) =>
    asUser(person, (r) => acceptInvitation(r, { token }), { writeWithoutDevice: true, connection: database });

  it('administrador convida para a própria companhia, e o banco não guarda o token', async () => {
    const email = newEmail();
    await invite(ana, family, email);

    expect(sent).toMatchObject([{ to: email, type: 'join_company' }]);
    const [row] = await admin`select company_id, role, workspace_ids, token_hash, created_by
                                from private.company_invitations where email = ${email}`;
    expect(row).toEqual({
      company_id: family,
      role: 'member',
      workspace_ids: [house],
      token_hash: hashToken(sent[0].token),
      created_by: ana.userId,
    });
    expect(await open(sent[0].token)).toMatchObject({
      type: 'join_company',
      email,
      role: 'member',
      workspaces: ['Casa Fictícia'],
      hasAccount: false,
    });
  });

  it('membro, administrador de outra companhia e Super Admin Master não convidam', async () => {
    await expect(invite(caio, family, newEmail())).rejects.toMatchObject({ code: 'forbidden' });
    for (const actor of [bruno, mia]) {
      await expect(invite(actor, family, newEmail())).rejects.toMatchObject({ code: 'company_not_found' });
    }
    const withoutDevice = { ...ana, sessionId: randomUUID() };
    await expect(invite(withoutDevice, family, newEmail())).rejects.toMatchObject({ code: 'session_not_approved' });
    expect(sent).toEqual([]);
  });

  it('ambientes do convite: ao menos um para membro, ativos e da companhia', async () => {
    const attempt = (options: Parameters<typeof invite>[3]) => invite(ana, family, newEmail(), options);

    await expect(attempt({ workspaceIds: [] })).rejects.toMatchObject({ code: 'invalid_workspaces' });
    await expect(attempt({ role: 'company_admin' })).rejects.toMatchObject({ code: 'invalid_workspaces' });
    for (const id of [retreat, randomUUID()]) {
      await expect(attempt({ workspaceIds: [house, id] })).rejects.toMatchObject({ code: 'workspace_not_found' });
    }
    await admin`update public.workspaces set status = 'inactive' where id = ${trips}`;
    await expect(attempt({ workspaceIds: [trips] })).rejects.toMatchObject({ code: 'workspace_not_found' });
    expect(sent).toEqual([]);

    await attempt({ role: 'company_admin', workspaceIds: [] });
    expect(sent).toHaveLength(1);
  });

  it('quem já está na lista, ativo ou não, não recebe convite', async () => {
    const attempt = () => invite(ana, family, caio.confirmedEmail!);

    await expect(attempt()).rejects.toMatchObject({ code: 'person_already_listed' });
    await inCompany(ana, family, (r) => changeCompanyMemberStatus(r, caio.userId, 'inactive'), database);
    await expect(attempt()).rejects.toMatchObject({ code: 'person_already_listed' });
    expect(sent).toEqual([]);

    // Em outra companhia, onde ele não está, vale.
    await invite(bruno, other, caio.confirmedEmail!, { workspaceIds: [retreat] });
    expect(await open(sent[0].token)).toMatchObject({ hasAccount: true });
  });

  it('convite novo cancela o anterior só na mesma companhia', async () => {
    const person = await createPerson(admin);
    const email = person.confirmedEmail!;
    await invite(ana, family, email);
    await invite(bruno, other, email, { workspaceIds: [retreat] });
    await invite(ana, family, email, { workspaceIds: [trips] });

    expect(await statuses(email)).toEqual(['revoked', 'pending', 'pending']);
    const [first, fromOther, second] = sent.map(({ token }) => token);
    expect(await open(first)).toBeUndefined();
    await expect(accept(person, first)).rejects.toMatchObject({ code: 'invalid_invitation' });
    expect(await accept(person, fromOther)).toBe(other);
    expect(await accept(person, second)).toBe(family);
  });

  it('dois convites ao mesmo tempo para o mesmo e-mail deixam um só valendo', async () => {
    const email = newEmail();
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const first = invite(ana, family, email, {}, async () => waiting);
    await expect.poll(async () => (await admin`select 1 from pg_stat_activity
      where usename = 'app_backend' and state = 'idle in transaction'`).length).toBeGreaterThan(0);
    const second = invite(ana, family, email).then(() => 'sent', (error: { code: string }) => error.code);
    await waitForLock(admin, 'company_invitations');
    release();
    await first;

    expect(await second).toBe('invitation_in_progress');
    expect(await statuses(email)).toEqual(['pending']);
    expect(sent).toEqual([]);
  });

  it('se o e-mail não sai, nada fica gravado e o convite anterior continua valendo', async () => {
    const email = newEmail();
    await invite(ana, family, email);
    const failing = async () => {
      throw new Error('fora do ar');
    };

    await expect(invite(ana, family, email, {}, failing)).rejects.toThrow('fora do ar');

    expect(await statuses(email)).toEqual(['pending']);
    expect(await open(sent[0].token)).toBeDefined();
  });

  it('cancelar vale na hora, uma vez, e só na própria companhia', async () => {
    const id = await invite(ana, family, newEmail());
    const revoke = (actor: Identity, company: string) =>
      inCompany(actor, company, (r) => revokeInvitation(r, id), database);

    await expect(revoke(bruno, other)).rejects.toMatchObject({ code: 'invitation_not_found' });
    await expect(revoke(caio, family)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await open(sent[0].token)).toBeDefined();

    await revoke(ana, family);
    expect(await open(sent[0].token)).toBeUndefined();
    await expect(revoke(ana, family)).rejects.toMatchObject({ code: 'invitation_not_found' });
  });

  describe('ambientes desativados antes do aceite', () => {
    const setStatus = (id: string, status: 'active' | 'inactive') =>
      admin`update public.workspaces set status = ${status} where id = ${id}`;

    it('sem nenhum ativo, abrir o link revoga o convite, e ele não volta', async () => {
      const email = newEmail();
      await invite(ana, family, email);
      await setStatus(house, 'inactive');

      expect(await open(sent[0].token)).toBeUndefined();
      expect(await statuses(email)).toEqual(['revoked']);
      await setStatus(house, 'active');
      expect(await open(sent[0].token)).toBeUndefined();

      const records = await admin`select action, actor_id, after ->> 'status' as status from private.audit_logs
        where entity = 'company_invitations' and after ->> 'company_id' = ${family} order by created_at`;
      expect([...records]).toEqual([
        { action: 'create', actor_id: ana.userId, status: 'pending' },
        // Sem login, não há autor.
        { action: 'update', actor_id: null, status: 'revoked' },
      ]);
    });

    it('desativado e reativado antes de abrir o link, continua valendo', async () => {
      await invite(ana, family, newEmail());
      await setStatus(house, 'inactive');
      await setStatus(house, 'active');

      expect(await open(sent[0].token)).toMatchObject({ workspaces: ['Casa Fictícia'] });
    });

    it('com um ainda ativo, mostra só ele', async () => {
      await invite(ana, family, newEmail(), { workspaceIds: [house, trips] });
      await setStatus(house, 'inactive');

      expect(await open(sent[0].token)).toMatchObject({ workspaces: ['Viagens Fictícias'] });
    });

    it('convite de administrador não depende de ambiente', async () => {
      await invite(ana, family, newEmail(), { role: 'company_admin', workspaceIds: [] });
      await setStatus(house, 'inactive');
      await setStatus(trips, 'inactive');

      expect(await open(sent[0].token)).toMatchObject({ role: 'company_admin', workspaces: [] });
    });
  });

  it('a lista separa as pessoas dos convites pendentes, revogados e vencidos', async () => {
    const [pending, revoked, expired] = [newEmail(), newEmail(), newEmail()];
    await invite(ana, family, pending);
    await invite(ana, family, pending, { workspaceIds: [trips] });
    const revokedId = await invite(ana, family, revoked);
    await inCompany(ana, family, (r) => revokeInvitation(r, revokedId), database);
    await invite(ana, family, expired);
    await admin`update private.company_invitations
      set created_at = now() - interval '169 hours', expires_at = now() - interval '1 hour' where email = ${expired}`;
    const joined = await createPerson(admin);
    await invite(ana, family, joined.confirmedEmail!);
    await accept(joined, sent.at(-1)!.token);
    await invite(bruno, other, newEmail(), { workspaceIds: [retreat] });

    const { people, invitations } = await list(ana, family);

    expect(people).toHaveLength(3);
    expect(people).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: ana.userId, role: 'company_admin', status: 'active', workspaces: [] }),
        expect.objectContaining({
          userId: joined.userId,
          email: joined.confirmedEmail,
          role: 'member',
          workspaces: [{ id: house, name: 'Casa Fictícia', status: 'active' }],
        }),
      ]),
    );
    expect(Object.fromEntries(invitations.map(({ email, status }) => [email, status]))).toEqual({
      [pending]: 'pending',
      [revoked]: 'revoked',
      [expired]: 'expired',
    });
    expect(invitations.find(({ email }) => email === pending)?.workspaceIds).toEqual([trips]);
    expect(JSON.stringify(invitations)).not.toContain('oken');
    await expect(list(caio, family)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(list(bruno, family)).rejects.toMatchObject({ code: 'company_not_found' });
  });

  describe('convite para criar companhia', () => {
    const grant = (actor: Identity, email: string, companyName = 'Nova Fictícia') =>
      asMaster(actor, (r) => inviteToCreateCompany(r, { email, companyName }, send), database);
    const companiesOf = async ({ userId }: Identity) =>
      (await admin`select c.name, m.role from public.companies c join public.company_members m on m.company_id = c.id
                   where m.user_id = ${userId} and c.created_by = ${userId} order by c.name`).map((row) => ({ ...row }));

    it('só o Super Admin Master envia, e o painel dele não alcança as companhias', async () => {
      for (const actor of [ana, caio]) {
        await expect(grant(actor, newEmail())).rejects.toMatchObject({ code: 'forbidden' });
      }
      const withoutDevice = { ...mia, sessionId: randomUUID() };
      await expect(grant(withoutDevice, newEmail())).rejects.toMatchObject({ code: 'session_not_approved' });
      expect(sent).toEqual([]);
      for (const table of ['companies', 'companyMembers', 'companyInvitations', 'workspaces'] as const) {
        await expect(asMaster(mia, (r) => r.read(table, ['status']), database)).rejects.toThrow(
          'não pode ser alcançada',
        );
      }
    });

    it('T36: usado duas vezes, mesmo ao mesmo tempo, cria uma companhia só', async () => {
      const person = await createPerson(admin);
      await grant(mia, person.confirmedEmail!);
      const [{ token }] = sent;
      expect(await open(token)).toMatchObject({ type: 'create_company', companyName: 'Nova Fictícia', hasAccount: true });

      const results = await Promise.allSettled([accept(person, token), accept(person, token)]);

      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: { code: 'invalid_invitation' },
      });
      await expect(accept(person, token)).rejects.toMatchObject({ code: 'invalid_invitation' });
      expect(await companiesOf(person)).toEqual([{ name: 'Nova Fictícia', role: 'company_admin' }]);
    });

    it('cada companhia tem o próprio convite; o repetido cancela o anterior', async () => {
      const person = await createPerson(admin);
      const email = person.confirmedEmail!;
      await grant(mia, email, 'Primeira Fictícia');
      await grant(mia, email, 'Segunda Fictícia');
      await grant(mia, email, 'Primeira Fictícia');

      await expect(accept(person, sent[0].token)).rejects.toMatchObject({ code: 'invalid_invitation' });
      await accept(person, sent[1].token);
      await accept(person, sent[2].token);
      expect((await companiesOf(person)).map(({ name }) => name)).toEqual(['Primeira Fictícia', 'Segunda Fictícia']);
    });

    it('não vale para outra pessoa, vencido, nem se quem enviou não é mais Super Admin Master', async () => {
      const person = await createPerson(admin);
      const temporary = await createPerson(admin);
      await admin`insert into private.user_privileges (auth_user_id, is_master) values (${temporary.userId}, true)`;
      await grant(temporary, person.confirmedEmail!, 'Do Temporário');
      await grant(mia, person.confirmedEmail!, 'Vencida');
      await admin`update private.company_creation_grants set created_at = now() - interval '169 hours',
        expires_at = now() - interval '1 hour' where company_name = 'Vencida' and email = ${person.confirmedEmail}`;

      await expect(accept(ana, sent[0].token)).rejects.toMatchObject({ code: 'invalid_invitation' });
      await admin`update private.user_privileges set is_master = false where auth_user_id = ${temporary.userId}`;
      for (const { token } of sent) {
        expect(await open(token)).toBeUndefined();
        await expect(accept(person, token)).rejects.toMatchObject({ code: 'invalid_invitation' });
      }
      expect(await companiesOf(person)).toEqual([]);
    });
  });
});
