import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deleteFixtureUser,
  createFixtureUser,
  signInAs,
  type FixtureUser,
} from './support/users';

const PERMISSION_DENIED = '42501';
const SCHEMA_NOT_EXPOSED = 'PGRST106';

// T02 visto de fora: as mesmas chamadas que alguém faria com o token do app em mãos.
describe('perfil e is_master pela API', () => {
  let ana: FixtureUser;
  let session: Awaited<ReturnType<typeof signInAs>>;

  beforeAll(async () => {
    ana = await createFixtureUser();
    session = await signInAs(ana);
  });

  afterAll(async () => {
    if (ana) await deleteFixtureUser(ana);
  });

  it('não altera is_master: o schema protegido não existe para a API', async () => {
    const { error } = await session
      .schema('private')
      .from('user_privileges')
      .update({ is_master: true })
      .eq('auth_user_id', ana.id);

    expect(error?.code).toBe(SCHEMA_NOT_EXPOSED);
  });

  it('não lê perfis', async () => {
    const { data, error } = await session.from('profiles').select('*');

    expect(error?.code).toBe(PERMISSION_DENIED);
    expect(data).toBeNull();
  });

  it('não cria o próprio perfil', async () => {
    const { error } = await session.from('profiles').insert({ auth_user_id: ana.id, name: 'Ana' });

    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it('não altera o próprio status', async () => {
    const { error } = await session
      .from('profiles')
      .update({ status: 'active' })
      .eq('auth_user_id', ana.id);

    expect(error?.code).toBe(PERMISSION_DENIED);
  });
});
