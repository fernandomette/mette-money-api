import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, inject } from 'vitest';
import type { Identity } from '../../../src/authentication.ts';
import { createFixtureUser } from './users';

/**
 * Conexão administrativa direta com o banco local, sem passar pela API nem pelo repositório.
 * Só para preparar dados e conferir o que ficou gravado.
 */
export const connectToDatabase = () => postgres(inject('databaseUrl'), { onnotice: () => {} });

/**
 * Aprova um login em um dispositivo novo, como o fluxo do card #9 fará, e devolve o dispositivo.
 * Serve só para os testes: a credencial é sorteada e ninguém a guarda.
 */
export async function approveSession(sql: postgres.Sql, userId: string, sessionId: string) {
  const [{ id }] = await sql`
    insert into private.user_devices (user_id, name, type, credential_hash, verified_at)
    values (${userId}, 'Aparelho Fictício', 'computer', ${randomBytes(32)}, now()) returning id`;
  await sql`insert into private.device_sessions (user_id, device_id, session_id)
            values (${userId}, ${id}, ${sessionId})`;
  return id as string;
}

/** Login já aprovado, sem token, para os testes que não passam por uma rota. */
export async function approvedSession(sql: postgres.Sql, userId: string): Promise<Identity> {
  const sessionId = randomUUID();
  await approveSession(sql, userId, sessionId);
  return { userId, sessionId, confirmedEmail: null, requestId: randomUUID() };
}

/** Pessoa nova com perfil ativo e login aprovado. O e-mail sai em `confirmedEmail`. */
export async function createPerson(sql: postgres.Sql, name = 'Pessoa Fictícia'): Promise<Identity> {
  const { id, email } = await createFixtureUser();
  await sql`insert into public.profiles (auth_user_id, name, email) values (${id}, ${name}, ${email})`;
  return { ...(await approvedSession(sql, id)), confirmedEmail: email };
}

/** Companhia nova, com as pessoas e o papel de cada uma. */
export async function createCompany(
  sql: postgres.Sql,
  people: [Identity, 'company_admin' | 'member'][],
  creator = people[0][0],
) {
  const id = randomUUID();
  await sql`insert into public.companies (id, name, created_by)
            values (${id}, 'Família Fictícia', ${creator.userId})`;
  for (const [person, role] of people) {
    await sql`insert into public.company_members (company_id, user_id, role)
              values (${id}, ${person.userId}, ${role})`;
  }
  return id;
}

/** Ambiente novo na companhia, liberado para estes membros. */
export async function createWorkspace(
  sql: postgres.Sql,
  companyId: string,
  creator: Identity | null,
  members: Identity[] = [],
  name = 'Casa Fictícia',
) {
  const id = randomUUID();
  await sql`insert into public.workspaces (id, name, company_id, created_by)
            values (${id}, ${name}, ${companyId}, ${creator?.userId ?? null})`;
  for (const { userId } of members) {
    await sql`insert into public.workspace_members (workspace_id, user_id) values (${id}, ${userId})`;
  }
  return id;
}

/** Espera até que uma consulta do backend nesta tabela esteja presa na trava de outra transação. */
export const waitForLock = (sql: postgres.Sql, table: string) =>
  expect
    .poll(async () => {
      const blocked = await sql`
        select pid from pg_stat_activity
        where usename = 'app_backend' and cardinality(pg_blocking_pids(pid)) > 0
          and query like ${`%"${table}"%`}`;
      return blocked.length;
    })
    .toBeGreaterThan(0);
