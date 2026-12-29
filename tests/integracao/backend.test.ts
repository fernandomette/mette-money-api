import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { sql as trecho } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { criarServidor } from '../../scripts/servidor-local.ts';
import { comoUsuario } from '../../src/banco/repositorio.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { profiles, userDevices, userPrivileges } from '../../src/banco/tabelas.ts';
import type { Identidade } from '../../src/autenticacao.ts';
import { conectarAoBanco, sessaoAprovada } from './apoio/banco';
import {
  clienteDoApp,
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const recusado = { cause: { code: PERMISSAO_NEGADA } };

describe('backend com Drizzle e app_backend', () => {
  let admin: ReturnType<typeof conectarAoBanco>;
  /** Uma conexão só, para toda transação reaproveitar a mesma: nada pode passar de uma para outra. */
  let banco: Banco;
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;

  /** Sessões aprovadas: sem elas, ninguém altera nada. */
  const sessoes = new Map<string, Identidade>();
  const como = (usuario: UsuarioFicticio) => sessoes.get(usuario.id)!;
  const nomeNoBanco = async (usuario: UsuarioFicticio) =>
    (await admin`select nome from public.profiles where auth_user_id = ${usuario.id}`)[0].nome;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    ana = await criarUsuarioFicticio();
    bruno = await criarUsuarioFicticio();
    await admin`insert into public.profiles (auth_user_id, nome)
                values (${ana.id}, 'Ana Fictícia'), (${bruno.id}, 'Bruno Fictício')`;
    for (const { id } of [ana, bruno]) sessoes.set(id, await sessaoAprovada(admin, id));
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  describe('no banco, pelo repositório', () => {
    const lerPerfil = (usuario: UsuarioFicticio, filtro = {}, conexao = banco) =>
      comoUsuario(como(usuario), (r) => r.ler('profiles', ['authUserId'], filtro), { conexao });
    const mudarNome = (usuario: UsuarioFicticio, nome: string, filtro = {}) =>
      comoUsuario(como(usuario), (r) => r.alterar('profiles', { nome }, filtro), { conexao: banco });

    it('sem filtro, Ana lê e altera só a própria linha', async () => {
      expect(await lerPerfil(ana)).toEqual([{ authUserId: ana.id }]);
      expect(await mudarNome(ana, 'Ana Alterada')).toBe(1);
      expect(await nomeNoBanco(ana)).toBe('Ana Alterada');
      expect(await nomeNoBanco(bruno)).toBe('Bruno Fictício');
    });

    it('pedindo a linha de Bruno pelo id, Ana não lê nem altera', async () => {
      const deBruno = { authUserId: bruno.id };

      expect(await lerPerfil(ana, deBruno)).toEqual([]);
      expect(await mudarNome(ana, 'Invadido', deBruno)).toBe(0);
      expect(await nomeNoBanco(bruno)).toBe('Bruno Fictício');
    });

    it('conta inativa é recusada antes de qualquer operação', async () => {
      await admin`update public.profiles set status = 'inativo' where auth_user_id = ${bruno.id}`;
      try {
        let executou = false;
        const pedido = comoUsuario(como(bruno), async () => (executou = true), { conexao: banco });
        await expect(pedido).rejects.toMatchObject({ status: 403, codigo: 'conta_inativa' });
        expect(executou).toBe(false);
      } finally {
        await admin`update public.profiles set status = 'ativo' where auth_user_id = ${bruno.id}`;
      }
    });

    it('perfil apagado não é lido nem alterado', async () => {
      const caio = await criarUsuarioFicticio();
      await admin`insert into public.profiles (auth_user_id, nome) values (${caio.id}, 'Caio Fictício')`;
      sessoes.set(caio.id, await sessaoAprovada(admin, caio.id));
      expect(await lerPerfil(caio)).toHaveLength(1);
      expect(await mudarNome(caio, 'Outro')).toBe(1);

      await admin`update public.profiles set deleted_at = now() where auth_user_id = ${caio.id}`;

      expect(await lerPerfil(caio)).toEqual([]);
      await expect(mudarNome(caio, 'De Novo')).rejects.toMatchObject({ codigo: 'sessao_nao_aprovada' });
    });

    it('chamadas simultâneas de pessoas diferentes não se misturam', async () => {
      const varias = criarBanco(inject('backendUrl'), { max: 3 });
      try {
        const pessoas = Array.from({ length: 30 }, (_, i) => (i % 2 ? ana : bruno));
        const lidas = await Promise.all(pessoas.map((pessoa) => lerPerfil(pessoa, {}, varias)));

        expect(lidas).toEqual(pessoas.map(({ id }) => [{ authUserId: id }]));
      } finally {
        await varias.$client.end();
      }
    });
  });

  // Mesmo com um erro no nosso código, o usuário do banco limita o estrago.
  describe('no banco, sem passar pelo repositório', () => {
    it.each(['postgres', 'service_role', 'authenticated', 'supabase_admin'])(
      'não assume o papel %s',
      async (papel) => {
        await expect(banco.execute(trecho.raw(`set role ${papel}`))).rejects.toMatchObject(recusado);
      },
    );

    it('não muda status, não apaga e não alcança o que não foi liberado', async () => {
      const tentar = (operacao: PromiseLike<unknown>) =>
        expect(Promise.resolve(operacao)).rejects.toMatchObject(recusado);

      await tentar(banco.update(profiles).set({ status: 'inativo' }));
      await tentar(banco.delete(profiles));
      await tentar(banco.select().from(userPrivileges));
      await tentar(banco.select().from(userDevices));
      await tentar(banco.execute(trecho`select email from auth.users`));
      await tentar(banco.execute(trecho`alter table public.profiles add column x int`));
      await tentar(banco.execute(trecho`create table public.x ()`));
    });
  });

  // Como o app fará: login no Supabase e chamada HTTP com o token.
  describe('pela rota /api/verificacao', () => {
    let servidor: Awaited<ReturnType<typeof criarServidor>>;
    let endereco: string;

    beforeAll(async () => {
      servidor = await criarServidor();
      await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
      endereco = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/verificacao`;
    });

    afterAll(() => new Promise((pronto) => servidor.close(pronto)));

    const chamar = (token?: string, parametros = '') =>
      fetch(endereco + parametros, { headers: token ? { authorization: `Bearer ${token}` } : {} });

    async function login(usuario: UsuarioFicticio) {
      const cliente = await entrarComo(usuario);
      const { data } = await cliente.auth.getSession();
      return { cliente, token: data.session!.access_token };
    }

    it('devolve o perfil de quem fez login', async () => {
      const { token } = await login(bruno);
      const resposta = await chamar(token);

      expect(resposta.status).toBe(200);
      expect(await resposta.json()).toEqual({
        usuario: { id: bruno.id, perfil: { nome: 'Bruno Fictício', status: 'ativo' } },
      });
    });

    it('quem é inativado com o app aberto é barrado na chamada seguinte', async () => {
      const { token } = await login(bruno);
      expect((await chamar(token)).status).toBe(200);

      await admin`update public.profiles set status = 'inativo' where auth_user_id = ${bruno.id}`;
      try {
        const resposta = await chamar(token);
        expect(resposta.status).toBe(403);
        expect(await resposta.json()).toMatchObject({ erro: { codigo: 'conta_inativa' } });
      } finally {
        await admin`update public.profiles set status = 'ativo' where auth_user_id = ${bruno.id}`;
      }
    });

    it('recusa mandar o id de outra pessoa', async () => {
      const { token } = await login(ana);

      expect((await chamar(token, `?user_id=${bruno.id}`)).status).toBe(422);
    });

    it('sem token, com token inventado ou adulterado, responde 401', async () => {
      const { token } = await login(ana);
      const [cabecalho, , assinatura] = token.split('.');
      const deBruno = Buffer.from(
        JSON.stringify({ sub: bruno.id, session_id: randomUUID(), exp: 4102444800 }),
      ).toString('base64url');

      for (const invalido of [undefined, 'abc', 'a.b.c', `${cabecalho}.${deBruno}.${assinatura}`]) {
        const resposta = await chamar(invalido);
        expect(resposta.status).toBe(401);
        expect(await resposta.json()).toMatchObject({ erro: { codigo: 'nao_autenticado' } });
      }
    });

    it('a chave pública do app não vale como login', async () => {
      expect((await chamar(inject('chavePublica'))).status).toBe(401);
    });

    it('token de quem já saiu da conta deixa de valer na hora', async () => {
      const { cliente, token } = await login(ana);
      expect((await chamar(token)).status).toBe(200);

      await cliente.auth.signOut();

      expect((await chamar(token)).status).toBe(401);
    });
  });

  it('pela API do Supabase, o app não lê nem altera a tabela, com ou sem login', async () => {
    for (const cliente of [clienteDoApp(), await entrarComo(ana)]) {
      const lido = await cliente.from('profiles').select('*');
      const alterado = await cliente.from('profiles').update({ nome: 'X' }).eq('auth_user_id', ana.id);

      expect(lido.error?.code).toBe(PERMISSAO_NEGADA);
      expect(alterado.error?.code).toBe(PERMISSAO_NEGADA);
    }
  });
});
