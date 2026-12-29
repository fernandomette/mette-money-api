import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { eq, sql as trecho } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { criarServidor } from '../../scripts/servidor-local.ts';
import { comoUsuario } from '../../src/banco/como-usuario.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { profiles, userPrivileges } from '../../src/banco/tabelas.ts';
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
  /** Uma conexão só, para toda transação reaproveitar a mesma. */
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

  describe('no banco, pelo Drizzle', () => {
    it('sem usuário identificado, não lê nem altera nenhuma linha', async () => {
      expect(await banco.select().from(profiles)).toEqual([]);
      expect(await banco.update(profiles).set({ nome: 'Invadido' }).returning()).toEqual([]);
    });

    it('sem filtro na consulta, Ana lê só a própria linha', async () => {
      const linhas = await comoUsuario(como(ana), (tx) => tx.select().from(profiles), banco);

      expect(linhas.map((linha) => linha.authUserId)).toEqual([ana.id]);
    });

    it('sem filtro na alteração, Ana muda só a própria linha', async () => {
      const alteradas = await comoUsuario(
        como(ana),
        (tx) => tx.update(profiles).set({ nome: 'Ana Alterada' }).returning(),
        banco,
      );

      expect(alteradas.map((linha) => linha.authUserId)).toEqual([ana.id]);
      expect(await nomeNoBanco(bruno)).toBe('Bruno Fictício');
    });

    it('pedindo a linha de Bruno pelo id, Ana não lê nem altera', async () => {
      const deBruno = eq(profiles.authUserId, bruno.id);
      const [lidas, alteradas] = await comoUsuario(
        como(ana),
        async (tx) => [
          await tx.select().from(profiles).where(deBruno),
          await tx.update(profiles).set({ nome: 'Invadido' }).where(deBruno).returning(),
        ],
        banco,
      );

      expect(lidas).toEqual([]);
      expect(alteradas).toEqual([]);
      expect(await nomeNoBanco(bruno)).toBe('Bruno Fictício');
    });

    it('conta inativa é recusada antes de qualquer operação', async () => {
      await admin`update public.profiles set status = 'inativo' where auth_user_id = ${bruno.id}`;
      try {
        let executou = false;
        const pedido = comoUsuario(como(bruno), async () => (executou = true), banco);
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
      const lerEAlterar = () =>
        comoUsuario(
          como(caio),
          async (tx) => [
            ...(await tx.select().from(profiles)),
            ...(await tx.update(profiles).set({ nome: 'Outro' }).returning()),
          ],
          banco,
        );
      expect(await lerEAlterar()).toHaveLength(2);

      await admin`update public.profiles set deleted_at = now() where auth_user_id = ${caio.id}`;

      expect(await lerEAlterar()).toEqual([]);
    });

    it('a identidade não passa para a transação seguinte na mesma conexão', async () => {
      const lerConexao = trecho`select pg_backend_pid() as pid,
        current_setting('request.jwt.claims', true) as identidade,
        current_setting('app.request_id', true) as chamada`;
      const [durante] = await comoUsuario(como(ana), (tx) => tx.execute(lerConexao), banco);
      const [depois] = await banco.transaction((tx) => tx.execute(lerConexao));

      expect(durante.identidade).toContain(ana.id);
      expect(depois.pid).toBe(durante.pid);
      expect(depois.identidade).toBeFalsy();
      expect(durante.chamada).toBeTruthy();
      expect(depois.chamada).toBeFalsy();
      expect(await banco.transaction((tx) => tx.select().from(profiles))).toEqual([]);
    });

    it('depois de um erro, tudo é desfeito e a identidade também some', async () => {
      const falha = comoUsuario(
        como(ana),
        async (tx) => {
          const alteradas = await tx.update(profiles).set({ nome: 'Pela Metade' }).returning();
          expect(alteradas).toHaveLength(1);
          throw new Error('falha no meio');
        },
        banco,
      );

      await expect(falha).rejects.toThrow('falha no meio');
      expect(await nomeNoBanco(ana)).not.toBe('Pela Metade');
      expect(await banco.select().from(profiles)).toEqual([]);
    });

    it('chamadas simultâneas de pessoas diferentes não se misturam', async () => {
      const varias = criarBanco(inject('backendUrl'), { max: 3 });
      try {
        const pessoas = Array.from({ length: 30 }, (_, i) => (i % 2 ? ana : bruno));
        const lidas = await Promise.all(
          pessoas.map((pessoa) =>
            comoUsuario(como(pessoa), (tx) => tx.select().from(profiles), varias),
          ),
        );
        expect(lidas.map((linhas) => linhas.map((linha) => linha.authUserId))).toEqual(
          pessoas.map((pessoa) => [pessoa.id]),
        );
      } finally {
        await varias.$client.end();
      }
    });

    it.each(['postgres', 'service_role', 'authenticated', 'supabase_admin'])(
      'não assume o papel %s',
      async (papel) => {
        await expect(banco.execute(trecho.raw(`set role ${papel}`))).rejects.toMatchObject(recusado);
      },
    );

    it('não se livra do RLS', async () => {
      await expect(
        banco.execute(trecho`alter role app_backend bypassrls`),
      ).rejects.toMatchObject(recusado);
      await expect(
        banco.execute(trecho`alter table public.profiles disable row level security`),
      ).rejects.toMatchObject(recusado);
      // Com `row_security = off`, o PostgreSQL recusa a consulta em vez de mostrar tudo.
      await expect(
        banco.transaction(async (tx) => {
          await tx.execute(trecho`set local row_security = off`);
          await tx.select().from(profiles);
        }),
      ).rejects.toMatchObject(recusado);
    });

    it('não muda status, não apaga e não alcança o que não foi liberado', async () => {
      const tentar = (operacao: Parameters<typeof comoUsuario>[1]) =>
        expect(comoUsuario(como(ana), operacao, banco)).rejects.toMatchObject(recusado);

      await tentar((tx) => tx.update(profiles).set({ status: 'inativo' }));
      await tentar((tx) => tx.delete(profiles));
      await tentar((tx) => tx.select().from(userPrivileges));
      await tentar((tx) => tx.execute(trecho`select email from auth.users`));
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
