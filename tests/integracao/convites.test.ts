import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identidade } from '../../src/autenticacao.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { comoUsuario } from '../../src/banco/repositorio.ts';
import { aceitarConvite } from '../../src/regras/convites.ts';
import { gerarToken, hashDoToken } from '../../src/tokens.ts';
import { conectarAoBanco, criarAmbiente, criarPessoa, esperarTrava } from './apoio/banco';

// T05: convite reutilizado, vencido ou de outra pessoa é negado, sem criar vínculo.
describe('aceitar convite', () => {
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: Identidade;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 2 });
    ana = await criarPessoa(admin);
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  /** Uma pessoa convidada para um ambiente novo da Ana. */
  async function convidar(papel: 'membro' | 'admin' = 'membro') {
    const [pessoa, ambienteId] = await Promise.all([criarPessoa(admin), criarAmbiente(admin, ana)]);
    const token = gerarToken();
    const [{ id }] = await admin`
      insert into private.workspace_invitations (workspace_id, email, role, token_hash)
      values (${ambienteId}, ${pessoa.emailConfirmado}, ${papel}, ${hashDoToken(token)}) returning id`;
    return { pessoa, ambienteId, token, conviteId: id as string };
  }

  const aceitar = (pessoa: Identidade, token: string) =>
    comoUsuario(pessoa, (repositorio) => aceitarConvite(repositorio, token), {
      gravarSemAparelho: true,
      conexao: banco,
    });

  const situacao = async (ambienteId: string) => {
    const vinculos = await admin`
      select user_id, role, status from public.workspace_members
      where workspace_id = ${ambienteId} and role <> 'proprietario'`;
    const [convite] = await admin`
      select status from private.workspace_invitations where workspace_id = ${ambienteId}`;
    return { vinculos: [...vinculos], convite: convite.status };
  };

  it('convite válido funciona uma vez, com o papel do convite, mesmo sem aparelho aprovado', async () => {
    const { pessoa, ambienteId, token, conviteId } = await convidar('admin');
    const semAparelho = { ...pessoa, sessaoId: crypto.randomUUID() };

    expect(await aceitar(semAparelho, token)).toBe(ambienteId);
    await expect(aceitar(pessoa, token)).rejects.toMatchObject({ codigo: 'convite_invalido' });

    expect(await situacao(ambienteId)).toEqual({
      vinculos: [{ user_id: pessoa.usuarioId, role: 'admin', status: 'ativo' }],
      convite: 'aceito',
    });
    const registros = await admin`
      select entidade, acao, actor_id, request_id from private.audit_logs
      where entidade_id in (${conviteId}, ${`${ambienteId}/${pessoa.usuarioId}`}) order by entidade`;
    const quem = { actor_id: pessoa.usuarioId, request_id: pessoa.requestId };
    expect([...registros]).toEqual([
      { entidade: 'workspace_invitations', acao: 'alterar', ...quem },
      { entidade: 'workspace_members', acao: 'criar', ...quem },
    ]);
  });

  type Convite = Awaited<ReturnType<typeof convidar>>;
  const NEGADOS: [string, (convite: Convite) => Promise<Partial<Convite> | void>][] = [
    ['de outra pessoa', async () => ({ pessoa: await criarPessoa(admin) })],
    ['com token inexistente', async () => ({ token: gerarToken() })],
    ['com token vazio', async () => ({ token: '' })],
    ['por quem não confirmou o e-mail', async ({ pessoa }) => ({ pessoa: { ...pessoa, emailConfirmado: null } })],
    ['vencido', async ({ conviteId }) => void (await admin`
      update private.workspace_invitations
      set created_at = now() - interval '169 hours', expires_at = now() - interval '1 hour' where id = ${conviteId}`)],
    ['revogado', async ({ conviteId }) => void (await admin`
      update private.workspace_invitations set status = 'revogado' where id = ${conviteId}`)],
    ['apagado', async ({ conviteId }) => void (await admin`
      update private.workspace_invitations set deleted_at = now() where id = ${conviteId}`)],
    ['para ambiente inativo', async ({ ambienteId }) => void (await admin`
      update public.workspaces set status = 'inativo' where id = ${ambienteId}`)],
    ['para ambiente apagado', async ({ ambienteId }) => void (await admin`
      update public.workspaces set deleted_at = now() where id = ${ambienteId}`)],
    ['por quem teve o perfil apagado', async ({ pessoa }) => void (await admin`
      update public.profiles set deleted_at = now() where auth_user_id = ${pessoa.usuarioId}`)],
  ];
  it.each(NEGADOS)('é negado %s, sem dizer o motivo', async (_, mudar) => {
    const convite = await convidar();
    const antes = await situacao(convite.ambienteId);
    const { pessoa, token } = { ...convite, ...(await mudar(convite)) };
    const esperado = { ...antes, convite: (await situacao(convite.ambienteId)).convite };

    await expect(aceitar(pessoa, token)).rejects.toMatchObject({
      status: 404,
      codigo: 'convite_invalido',
    });

    expect(await situacao(convite.ambienteId)).toEqual(esperado);
  });

  it('conta inativa é recusada', async () => {
    const { pessoa, ambienteId, token } = await convidar();
    await admin`update public.profiles set status = 'inativo' where auth_user_id = ${pessoa.usuarioId}`;

    await expect(aceitar(pessoa, token)).rejects.toMatchObject({ codigo: 'conta_inativa' });
    expect((await situacao(ambienteId)).vinculos).toEqual([]);
  });

  it('quem já tem vínculo não muda de papel nem volta, e o convite continua pendente', async () => {
    const { pessoa, ambienteId, token } = await convidar('admin');
    await admin`insert into public.workspace_members (workspace_id, user_id, status)
                values (${ambienteId}, ${pessoa.usuarioId}, 'inativo')`;

    await expect(aceitar(pessoa, token)).rejects.toMatchObject({ codigo: 'vinculo_ja_existe' });

    expect(await situacao(ambienteId)).toEqual({
      vinculos: [{ user_id: pessoa.usuarioId, role: 'membro', status: 'inativo' }],
      convite: 'pendente',
    });
  });

  // O caso mais difícil: o segundo aceite começa antes de o primeiro terminar.
  it('dois aceites ao mesmo tempo criam um vínculo só', async () => {
    const { pessoa, ambienteId, token } = await convidar();
    let liberar = () => {};
    const espera = new Promise<void>((pronto) => (liberar = pronto));
    let aceitou = () => {};
    const primeiroAceitou = new Promise<void>((pronto) => (aceitou = pronto));

    const primeiro = comoUsuario(
      pessoa,
      async (repositorio) => {
        await aceitarConvite(repositorio, token);
        aceitou();
        await espera;
      },
      { gravarSemAparelho: true, conexao: banco },
    );
    await primeiroAceitou;
    // Sem `await`: esta chamada fica presa até a primeira transação terminar.
    const segundo = aceitar(pessoa, token).then(
      () => 'aceito',
      (erro: { codigo: string }) => erro.codigo,
    );
    await esperarTrava(admin, 'workspace_invitations');
    liberar();
    await primeiro;

    expect(await segundo).toBe('convite_invalido');
    expect(await situacao(ambienteId)).toEqual({
      vinculos: [{ user_id: pessoa.usuarioId, role: 'membro', status: 'ativo' }],
      convite: 'aceito',
    });
  });
});
