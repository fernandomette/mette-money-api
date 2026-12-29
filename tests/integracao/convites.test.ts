import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identidade } from '../../src/autenticacao.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { comoUsuario } from '../../src/banco/repositorio.ts';
import { aceitarConvite } from '../../src/regras/convites.ts';
import { gerarToken, hashDoToken } from '../../src/tokens.ts';
import { conectarAoBanco, criarAmbiente, criarCompanhia, criarPessoa, esperarTrava } from './apoio/banco';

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

  /** Uma pessoa convidada pela Ana para um ambiente novo, de uma companhia nova. */
  async function convidar(papel: 'membro' | 'admin' = 'membro', convidadoPor = ana) {
    const pessoa = await criarPessoa(admin);
    const companhiaId = await criarCompanhia(admin, [[ana, 'administrador']]);
    const ambienteId = await criarAmbiente(admin, companhiaId, ana);
    const token = await enviar(pessoa, ambienteId, papel, convidadoPor);
    const [{ id }] = await admin`
      select id from private.workspace_invitations where workspace_id = ${ambienteId}`;
    return { pessoa, companhiaId, ambienteId, token, conviteId: id as string };
  }

  async function enviar(
    pessoa: Identidade,
    ambienteId: string,
    papel: 'membro' | 'admin' = 'membro',
    convidadoPor = ana,
  ) {
    const token = gerarToken();
    await admin`
      insert into private.workspace_invitations (workspace_id, email, role, token_hash, created_by)
      values (${ambienteId}, ${pessoa.emailConfirmado}, ${papel}, ${hashDoToken(token)}, ${convidadoPor.usuarioId})`;
    return token;
  }

  const aceitar = (pessoa: Identidade, token: string) =>
    comoUsuario(pessoa, (repositorio) => aceitarConvite(repositorio, token), {
      gravarSemAparelho: true,
      conexao: banco,
    });

  /** Vínculos com a companhia, menos o da Ana, ambientes liberados e situação do convite. */
  const situacao = async (ambienteId: string) => {
    const vinculos = await admin`
      select m.user_id, m.role, m.status from public.company_members m
      join public.workspaces w on w.company_id = m.company_id
      where w.id = ${ambienteId} and m.user_id <> ${ana.usuarioId}`;
    const liberado = await admin`
      select user_id from public.workspace_members where workspace_id = ${ambienteId}`;
    const [convite] = await admin`
      select status from private.workspace_invitations where workspace_id = ${ambienteId}`;
    return {
      vinculos: [...vinculos],
      liberado: liberado.map(({ user_id }) => user_id),
      convite: convite.status,
    };
  };

  it('convite válido funciona uma vez, com o papel do convite, mesmo sem aparelho aprovado', async () => {
    const { pessoa, companhiaId, ambienteId, token, conviteId } = await convidar('admin');
    const semAparelho = { ...pessoa, sessaoId: crypto.randomUUID() };

    expect(await aceitar(semAparelho, token)).toBe(ambienteId);
    await expect(aceitar(pessoa, token)).rejects.toMatchObject({ codigo: 'convite_invalido' });

    expect(await situacao(ambienteId)).toEqual({
      vinculos: [{ user_id: pessoa.usuarioId, role: 'administrador', status: 'ativo' }],
      // Administrador alcança todos os ambientes sem precisar de linha em cada um.
      liberado: [],
      convite: 'aceito',
    });
    const registros = await admin`
      select entidade, acao, actor_id, request_id from private.audit_logs
      where entidade_id in (${conviteId}, ${`${companhiaId}/${pessoa.usuarioId}`}) order by entidade`;
    const quem = { actor_id: pessoa.usuarioId, request_id: pessoa.requestId };
    expect([...registros]).toEqual([
      { entidade: 'company_members', acao: 'criar', ...quem },
      { entidade: 'workspace_invitations', acao: 'alterar', ...quem },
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
    ['para companhia inativa', async ({ companhiaId }) => void (await admin`
      update public.companies set status = 'inativo' where id = ${companhiaId}`)],
    ['para companhia apagada', async ({ companhiaId }) => void (await admin`
      update public.companies set deleted_at = now() where id = ${companhiaId}`)],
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
    const CASOS = [
      { papel: 'admin', role: 'membro', status: 'ativo', apagado: null },
      { papel: 'membro', role: 'administrador', status: 'ativo', apagado: null },
      { papel: 'membro', role: 'membro', status: 'inativo', apagado: null },
      { papel: 'membro', role: 'membro', status: 'ativo', apagado: new Date() },
    ] as const;
    for (const { papel, role, status, apagado } of CASOS) {
      const { pessoa, companhiaId, ambienteId, token } = await convidar(papel);
      await admin`insert into public.company_members (company_id, user_id, role, status, deleted_at)
                  values (${companhiaId}, ${pessoa.usuarioId}, ${role}, ${status}, ${apagado})`;

      await expect(aceitar(pessoa, token)).rejects.toMatchObject({ codigo: 'vinculo_ja_existe' });

      expect(await situacao(ambienteId)).toEqual({
        vinculos: [{ user_id: pessoa.usuarioId, role, status }],
        liberado: [],
        convite: 'pendente',
      });
    }
  });

  it('quem já é membro recebe outro ambiente, com um vínculo só na companhia', async () => {
    const { pessoa, companhiaId, ambienteId, token } = await convidar();
    const outro = await criarAmbiente(admin, companhiaId, ana, [], 'Viagens Fictícias');
    await aceitar(pessoa, token);

    expect(await aceitar(pessoa, await enviar(pessoa, outro))).toBe(outro);

    for (const id of [ambienteId, outro]) {
      expect(await situacao(id)).toMatchObject({
        vinculos: [{ role: 'membro', status: 'ativo' }],
        liberado: [pessoa.usuarioId],
      });
    }
  });

  // T35: membro também vê dados financeiros, então vale para os dois papéis.
  describe('quando quem aceita é o Master', () => {
    const tornarMaster = ({ usuarioId }: Identidade) =>
      admin`insert into private.user_privileges (auth_user_id, is_admin) values (${usuarioId}, true)`;

    it.each(['membro', 'admin'] as const)('convidado por uma administradora, entra como %s', async (papel) => {
      const { pessoa, ambienteId, token } = await convidar(papel);
      await tornarMaster(pessoa);

      expect(await aceitar(pessoa, token)).toBe(ambienteId);
    });

    it('convite dele mesmo, de um membro, de quem saiu ou sem autor não serve', async () => {
      const ninguem = { ...ana, usuarioId: null as unknown as string };
      for (const papel of ['membro', 'admin'] as const) {
        for (const autor of ['ele mesmo', 'membro', 'ex-administrador', 'sem autor']) {
          const { pessoa, companhiaId, ambienteId, conviteId, token } = await convidar(papel);
          await tornarMaster(pessoa);
          const outra = await criarPessoa(admin);
          await admin`insert into public.company_members (company_id, user_id, role, deleted_at) values
            (${companhiaId}, ${outra.usuarioId}, ${autor === 'membro' ? 'membro' : 'administrador'},
             ${autor === 'ex-administrador' ? new Date() : null})`;
          const quem = autor === 'ele mesmo' ? pessoa : autor === 'sem autor' ? ninguem : outra;
          await admin`update private.workspace_invitations set created_by = ${quem.usuarioId} where id = ${conviteId}`;

          await expect(aceitar(pessoa, token), autor).rejects.toMatchObject({ codigo: 'master_sem_convite' });

          const { vinculos, convite } = await situacao(ambienteId);
          expect(vinculos.map(({ user_id }) => user_id)).toEqual([outra.usuarioId]);
          expect(convite).toBe('pendente');
        }
      }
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
      liberado: [pessoa.usuarioId],
      convite: 'aceito',
    });
  });
});
