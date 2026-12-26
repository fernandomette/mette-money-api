import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apagarUsuarioFicticio,
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const SCHEMA_NAO_EXPOSTO = 'PGRST106';

// T02 visto de fora: as mesmas chamadas que alguém faria com o token do app em mãos.
describe('perfil e is_admin pela API', () => {
  let ana: UsuarioFicticio;
  let sessao: Awaited<ReturnType<typeof entrarComo>>;

  beforeAll(async () => {
    ana = await criarUsuarioFicticio();
    sessao = await entrarComo(ana);
  });

  afterAll(async () => {
    if (ana) await apagarUsuarioFicticio(ana);
  });

  it('não altera is_admin: o schema protegido não existe para a API', async () => {
    const { error } = await sessao
      .schema('private')
      .from('user_privileges')
      .update({ is_admin: true })
      .eq('auth_user_id', ana.id);

    expect(error?.code).toBe(SCHEMA_NAO_EXPOSTO);
  });

  it('não lê perfis', async () => {
    const { data, error } = await sessao.from('profiles').select('*');

    expect(error?.code).toBe(PERMISSAO_NEGADA);
    expect(data).toBeNull();
  });

  it('não cria o próprio perfil', async () => {
    const { error } = await sessao.from('profiles').insert({ auth_user_id: ana.id, nome: 'Ana' });

    expect(error?.code).toBe(PERMISSAO_NEGADA);
  });

  it('não altera o próprio status', async () => {
    const { error } = await sessao
      .from('profiles')
      .update({ status: 'ativo' })
      .eq('auth_user_id', ana.id);

    expect(error?.code).toBe(PERMISSAO_NEGADA);
  });
});
