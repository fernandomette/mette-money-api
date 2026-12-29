import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { type Identidade, identificar } from '../../src/autenticacao.ts';
import { comoUsuario } from '../../src/banco/como-usuario.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { profiles, workspaceMembers, workspaces } from '../../src/banco/tabelas.ts';
import { validar } from '../../src/http/erros.ts';
import { rota } from '../../src/http/rota.ts';
import { aprovarSessao, conectarAoBanco, sessaoAprovada } from './apoio/banco';
import {
  clienteDeArquivos,
  clienteDoApp,
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const SCHEMA_NAO_EXPOSTO = 'PGRST106';

type Cliente = ReturnType<typeof clienteDoApp>;

// T01: a Ana, com login verdadeiro e sessão aprovada, tenta alcançar o ambiente do Bruno.
describe('isolamento entre ambientes', () => {
  const familia = randomUUID();
  const outra = randomUUID();
  const casa = randomUUID();
  const sitio = randomUUID();
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;
  let caio: UsuarioFicticio;
  let app: Cliente;
  let token: string;
  let dispositivo: string;
  let comoAna: Identidade;
  let comoBruno: Identidade;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    [ana, bruno, caio] = await Promise.all([
      criarUsuarioFicticio(),
      criarUsuarioFicticio(),
      criarUsuarioFicticio(),
    ]);
    await admin.begin(async (tx) => {
      await tx`insert into public.profiles (auth_user_id, nome) values
        (${ana.id}, 'Ana Fictícia'), (${bruno.id}, 'Bruno Fictício'), (${caio.id}, 'Caio Fictício')`;
      await tx`insert into public.companies (id, nome) values
        (${familia}, 'Família Fictícia'), (${outra}, 'Outra Fictícia')`;
      await tx`insert into public.company_members (company_id, user_id, role) values
        (${familia}, ${ana.id}, 'administrador'), (${outra}, ${bruno.id}, 'administrador'),
        (${familia}, ${caio.id}, 'membro'), (${outra}, ${caio.id}, 'membro')`;
      await tx`insert into public.workspaces (id, nome, company_id) values
        (${casa}, 'Casa Fictícia', ${familia}), (${sitio}, 'Sítio Fictício', ${outra})`;
      await tx`insert into public.workspace_members (workspace_id, user_id) values
        (${casa}, ${caio.id}), (${sitio}, ${caio.id})`;
    });
    app = await entrarComo(ana);
    token = (await app.auth.getSession()).data.session!.access_token;
    comoAna = await identificar(chamada(casa), randomUUID());
    dispositivo = await aprovarSessao(admin, ana.id, comoAna.sessaoId);
    comoBruno = await sessaoAprovada(admin, bruno.id);
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  const chamada = (ambiente: string) =>
    new Request(`http://127.0.0.1/api/teste?workspace_id=${ambiente}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  // Ainda não existe rota de ambiente. Esta usa as mesmas peças das próximas e, de propósito, não
  // confere o vínculo: quem precisa segurar aqui é o banco.
  const pedirAmbiente = async (ambiente: string) => {
    const resposta = await rota('GET', async (req, requestId) => {
      const identidade = await identificar(req, requestId);
      const { workspace_id } = validar(
        z.strictObject({ workspace_id: z.uuid() }),
        Object.fromEntries(new URL(req.url).searchParams),
      );
      return comoUsuario(
        identidade,
        async (tx) => ({
          ambientes: await tx
            .select({ nome: workspaces.nome })
            .from(workspaces)
            .where(eq(workspaces.id, workspace_id)),
          vinculos: (
            await tx
              .select()
              .from(workspaceMembers)
              .where(eq(workspaceMembers.workspaceId, workspace_id))
          ).length,
        }),
        banco,
      );
    })(chamada(ambiente));
    expect(resposta.status).toBe(200);
    return resposta.json();
  };

  const semFiltro = (identidade: Identidade) =>
    comoUsuario(
      identidade,
      async (tx) => ({
        ambientes: (await tx.select().from(workspaces)).map((linha) => linha.id),
        vinculos: (await tx.select().from(workspaceMembers)).map((linha) => linha.workspaceId),
        perfis: (await tx.select().from(profiles)).map((linha) => linha.authUserId),
      }),
      banco,
    );

  const vinculosDoSitio = () =>
    admin`select user_id, role, status, deleted_at from public.workspace_members
          where workspace_id = ${sitio} order by user_id`;

  describe('pelo backend', () => {
    it('trocar o workspace_id pelo de Bruno não devolve nada', async () => {
      expect(await pedirAmbiente(casa)).toEqual({
        ambientes: [{ nome: 'Casa Fictícia' }],
        vinculos: 1,
      });
      const nada = { ambientes: [], vinculos: 0 };
      expect(await pedirAmbiente(sitio)).toEqual(nada);
      // Igual a um ambiente que não existe: a resposta não revela que o de Bruno existe.
      expect(await pedirAmbiente(randomUUID())).toEqual(nada);
    });

    it('sem nenhum filtro, a consulta só traz o ambiente e o perfil de quem pediu', async () => {
      expect(await semFiltro(comoAna)).toEqual({
        ambientes: [casa],
        vinculos: [casa],
        perfis: [ana.id],
      });
    });

    it('Ana não altera, não apaga e não cria nada no ambiente de Bruno', async () => {
      const antes = await vinculosDoSitio();
      const alteradas = await comoUsuario(
        comoAna,
        async (tx) => [
          ...(await tx
            .update(workspaceMembers)
            .set({ status: 'inativo' })
            .where(eq(workspaceMembers.workspaceId, sitio))
            .returning()),
          ...(await tx
            .update(workspaceMembers)
            .set({ deletedAt: new Date() })
            .where(eq(workspaceMembers.workspaceId, sitio))
            .returning()),
        ],
        banco,
      );
      expect(alteradas).toEqual([]);

      const criar = comoUsuario(
        comoAna,
        (tx) =>
          tx.insert(workspaceMembers).values({ workspaceId: sitio, userId: ana.id }),
        banco,
      );
      await expect(criar).rejects.toMatchObject({ cause: { code: PERMISSAO_NEGADA } });
      expect([...(await vinculosDoSitio())]).toEqual([...antes]);
    });

    // T03: a senha certa não basta.
    it('outro login da Ana, sem dispositivo aprovado, só lê o próprio perfil', async () => {
      const semAprovacao = { ...comoAna, sessaoId: randomUUID() };
      const comSessaoDeBruno = { ...comoAna, sessaoId: comoBruno.sessaoId };

      for (const identidade of [semAprovacao, comSessaoDeBruno]) {
        expect(await semFiltro(identidade)).toEqual({
          ambientes: [],
          vinculos: [],
          perfis: [ana.id],
        });
      }
    });

    // T04: vale já na chamada seguinte, com o mesmo token.
    it('revogar o dispositivo bloqueia a chamada seguinte', async () => {
      await admin`update private.user_devices set revoked_at = now() where id = ${dispositivo}`;
      try {
        expect(await pedirAmbiente(casa)).toEqual({ ambientes: [], vinculos: 0 });
      } finally {
        await admin`update private.user_devices set revoked_at = null where id = ${dispositivo}`;
      }
      expect(await pedirAmbiente(casa)).toMatchObject({ vinculos: 1 });
    });
  });

  describe('exclusão lógica', () => {
    it('apagar com filtro e retorno funciona, e a linha some das próximas consultas', async () => {
      const filtro = and(
        eq(workspaceMembers.workspaceId, sitio),
        eq(workspaceMembers.userId, caio.id),
      );
      const [apagadas, naMesmaTransacao] = await comoUsuario(
        comoBruno,
        async (tx) => [
          await tx
            .update(workspaceMembers)
            .set({ deletedAt: new Date('2000-01-01') })
            .where(filtro)
            .returning(),
          await tx.select().from(workspaceMembers).where(filtro),
        ],
        banco,
      );
      expect(apagadas).toHaveLength(1);
      // Documentado no AGENTS.md: só quem apagou, e só até o fim da transação, ainda vê a linha.
      expect(naMesmaTransacao).toHaveLength(1);

      const [depois, restauradas] = await comoUsuario(
        comoBruno,
        async (tx) => [
          await tx.select().from(workspaceMembers),
          await tx.update(workspaceMembers).set({ deletedAt: null }).where(filtro).returning(),
        ],
        banco,
      );
      expect(depois).toEqual([]);
      expect(restauradas).toEqual([]);

      const [linha] = await admin`
        select deleted_by, deleted_at > now() - interval '1 minute' as agora
        from public.workspace_members where workspace_id = ${sitio} and user_id = ${caio.id}`;
      expect(linha).toEqual({ deleted_by: bruno.id, agora: true });
      const registros = await admin`
        select acao, actor_id, depois ->> 'workspace_id' as ambiente from private.audit_logs
        where entidade_id = ${`${sitio}/${caio.id}`} and acao <> 'criar'`;
      expect([...registros]).toEqual([{ acao: 'apagar', actor_id: bruno.id, ambiente: sitio }]);
    });
  });

  // Os mesmos pedidos que alguém faria com a chave pública e o token do app em mãos.
  describe('direto no Supabase, com ou sem login', () => {
    const clientes = () => [clienteDoApp(), app];

    it('nenhuma tabela do projeto é lida, criada, alterada ou apagada', async () => {
      const tabelas = await admin<{ schema: string; nome: string; coluna: string }[]>`
        select n.nspname as schema, c.relname as nome,
          (select attname from pg_attribute where attrelid = c.oid and attnum = 1) as coluna
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')`;
      expect(tabelas.length).toBeGreaterThanOrEqual(13);

      for (const cliente of clientes()) {
        for (const { schema, nome, coluna } of tabelas) {
          const tabela = () => cliente.schema(schema).from(nome);
          const respostas = await Promise.all([
            tabela().select('*'),
            tabela().insert({ [coluna]: randomUUID() } as never),
            tabela().update({ [coluna]: randomUUID() } as never).eq(coluna, sitio),
            tabela().delete().eq(coluna, sitio),
          ]);
          for (const { data, error } of respostas) {
            expect(data).toBeNull();
            expect(error?.code, `${schema}.${nome}`).toBe(
              schema === 'public' ? PERMISSAO_NEGADA : SCHEMA_NAO_EXPOSTO,
            );
          }
        }
      }
    });

    it('nenhuma função do projeto é chamada', async () => {
      const funcoes = await admin<{ nome: string }[]>`
        select proname as nome from pg_proc
        where pronamespace in ('public'::regnamespace, 'private'::regnamespace)`;
      expect(funcoes.length).toBeGreaterThan(0);

      for (const cliente of clientes()) {
        for (const { nome } of funcoes) {
          expect((await cliente.rpc(nome)).error?.code, nome).toBe('PGRST202');
          const { error } = await cliente.schema('private').rpc(nome);
          expect(error?.code, nome).toBe(SCHEMA_NAO_EXPOSTO);
        }
      }
    });

    it('o GraphQL não mostra nenhuma tabela', async () => {
      for (const autorizacao of [inject('chavePublica'), token]) {
        const resposta = await fetch(`${inject('apiUrl')}/graphql/v1`, {
          method: 'POST',
          headers: {
            apikey: inject('chavePublica'),
            authorization: `Bearer ${autorizacao}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ query: '{ __schema { types { name } } }' }),
        });
        expect(await resposta.text()).not.toMatch(/workspace|compan|profile|device|audit/i);
      }
    });
  });

  describe('arquivos e tempo real', () => {
    it('nenhum arquivo é listado, baixado, enviado ou apagado', async () => {
      const arquivos = clienteDeArquivos();
      const pasta = `teste-${randomUUID()}`;
      const nome = `${sitio}/ficticio.txt`;
      const conteudo = new Blob(['conteudo ficticio'], { type: 'text/plain' });
      expect((await arquivos.createBucket(pasta, { public: false })).error).toBeNull();
      try {
        expect((await arquivos.from(pasta).upload(nome, conteudo)).error).toBeNull();

        for (const { storage } of [clienteDoApp(), app]) {
          expect((await storage.listBuckets()).data ?? []).toEqual([]);
          expect((await storage.from(pasta).list(sitio)).data ?? []).toEqual([]);
          expect((await storage.from(pasta).download(nome)).data).toBeNull();
          expect((await storage.from(pasta).createSignedUrl(nome, 60)).data).toBeNull();
          expect((await storage.from(pasta).upload(`${casa}/x.txt`, conteudo)).error).not.toBeNull();
          expect((await storage.createBucket(`x-${randomUUID()}`)).error).not.toBeNull();
          await storage.from(pasta).remove([nome]);
        }
        // Continua lá: o pedido de apagar não teve efeito.
        expect((await arquivos.from(pasta).download(nome)).error).toBeNull();
      } finally {
        await arquivos.emptyBucket(pasta);
        await arquivos.deleteBucket(pasta);
      }
    });

    // A primeira conexão com o Realtime pode levar alguns segundos.
    it('canal privado é recusado e nenhuma tabela é transmitida', { timeout: 30_000 }, async () => {
      const tentar = async (cliente: Cliente) => {
        const privado = cliente.channel(`ambiente:${sitio}`, { config: { private: true } });
        const mudancas = cliente.channel(`mudancas-${randomUUID()}`);
        const respostas = await Promise.all([
          new Promise((pronto) => privado.subscribe((situacao, erro) => pronto([situacao, erro?.message]))),
          new Promise((pronto) =>
            mudancas
              .on('postgres_changes', { event: '*', schema: 'public' }, pronto)
              .on('system', {}, pronto)
              .subscribe(),
          ),
        ]);
        await cliente.removeAllChannels();
        return respostas;
      };

      for (const [canal, transmissao] of await Promise.all([tentar(clienteDoApp()), tentar(app)])) {
        expect(canal).toEqual(['CHANNEL_ERROR', expect.stringContaining('Unauthorized')]);
        expect(transmissao).toMatchObject({
          status: 'error',
          message: expect.stringContaining('Unable to subscribe to changes'),
        });
      }
    });
  });
});
