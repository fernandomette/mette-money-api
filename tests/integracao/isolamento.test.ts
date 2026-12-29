import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { type Identidade, identificar } from '../../src/autenticacao.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { comoUsuario, noAmbiente, type Repositorio } from '../../src/banco/repositorio.ts';
import { validar } from '../../src/http/erros.ts';
import { rota } from '../../src/http/rota.ts';
import { mudarStatusDaPessoa, retirarPessoa } from '../../src/regras/membros.ts';
import { aprovarSessao, conectarAoBanco, criarAmbiente, criarCompanhia, criarPessoa } from './apoio/banco';
import { clienteDeArquivos, clienteDoApp, criarUsuarioFicticio, entrarComo } from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';
const SCHEMA_NAO_EXPOSTO = 'PGRST106';

type Cliente = ReturnType<typeof clienteDoApp>;

// T01: a Ana, com login verdadeiro e sessão aprovada, tenta alcançar o ambiente do Bruno.
// Casa é da companhia da Ana e do Davi; Sítio, da companhia do Bruno. Caio é membro das duas, com os dois
// ambientes liberados; Mia, Master sem vínculo; Fábio foi retirado da companhia da Ana.
describe('isolamento entre ambientes', () => {
  let familia: string;
  let outra: string;
  let casa: string;
  let sitio: string;
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let app: Cliente;
  let token: string;
  let ana: Identidade;
  let bruno: Identidade;
  let caio: Identidade;
  let davi: Identidade;
  let mia: Identidade;
  let fabio: Identidade;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    const usuarioAna = await criarUsuarioFicticio();
    await admin`insert into public.profiles (auth_user_id, nome) values (${usuarioAna.id}, 'Ana Fictícia')`;
    app = await entrarComo(usuarioAna);
    token = (await app.auth.getSession()).data.session!.access_token;
    ana = await identificar(chamada(randomUUID()), randomUUID());
    await aprovarSessao(admin, ana.usuarioId, ana.sessaoId);
    [bruno, caio, davi, mia, fabio] = await Promise.all(
      Array.from({ length: 5 }, () => criarPessoa(admin)),
    );
    familia = await criarCompanhia(admin, [
      [ana, 'administrador'],
      [davi, 'administrador'],
      [caio, 'membro'],
      [fabio, 'membro'],
    ]);
    outra = await criarCompanhia(admin, [[bruno, 'administrador'], [caio, 'membro']]);
    casa = await criarAmbiente(admin, familia, ana, [caio, fabio]);
    sitio = await criarAmbiente(admin, outra, bruno, [caio], 'Sítio Fictício');
    await admin`insert into private.user_privileges (auth_user_id, is_admin) values (${mia.usuarioId}, true)`;
    await admin`update public.company_members set deleted_at = now() where user_id = ${fabio.usuarioId}`;
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  const chamada = (ambiente: string) =>
    new Request(`http://127.0.0.1/api/teste?workspace_id=${ambiente}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  // Ainda não existe rota de ambiente. Esta usa as mesmas peças das próximas.
  const pedirAmbiente = async (ambiente: string) => {
    const resposta = await rota('GET', async (req, requestId) => {
      const quem = await identificar(req, requestId);
      const { workspace_id } = validar(
        z.strictObject({ workspace_id: z.uuid() }),
        Object.fromEntries(new URL(req.url).searchParams),
      );
      return noAmbiente(
        quem,
        workspace_id,
        async (repositorio) => ({
          ambientes: await repositorio.ler('workspaces', ['nome']),
          vinculos: (await repositorio.ler('workspaceMembers', ['userId'])).length,
        }),
        banco,
      );
    })(chamada(ambiente));
    return { status: resposta.status, corpo: await resposta.json() };
  };

  const nomes = () => new Map([[casa, 'casa'], [sitio, 'sitio']]);
  const meus = async (quem: Identidade) =>
    (await comoUsuario(quem, (repositorio) => repositorio.meusAmbientes(), { conexao: banco }))
      .map(({ id }) => nomes().get(id))
      .sort();
  /** Os ambientes que a pessoa consegue abrir, tentando os dois. */
  const abre = async (quem: Identidade) => {
    const abertos: (string | undefined)[] = [];
    for (const [id, nome] of nomes()) {
      try {
        await noAmbiente(quem, id, async () => abertos.push(nome), banco);
      } catch (erro) {
        expect(erro).toMatchObject({
          codigo: expect.stringMatching(/^(ambiente_nao_encontrado|sessao_nao_aprovada|conta_inativa)$/),
        });
      }
    }
    return abertos.sort();
  };
  const linhas = (ambiente: string) =>
    admin`select * from public.workspace_members where workspace_id = ${ambiente} order by user_id`;

  describe('pelo backend', () => {
    it('trocar o workspace_id pelo de Bruno responde como se ele não existisse', async () => {
      expect(await pedirAmbiente(casa)).toEqual({
        status: 200,
        corpo: { ambientes: [{ nome: 'Casa Fictícia' }], vinculos: 2 },
      });
      const doBruno = await pedirAmbiente(sitio);
      expect(doBruno).toMatchObject({ status: 404, corpo: { erro: { codigo: 'ambiente_nao_encontrado' } } });
      expect(await pedirAmbiente(randomUUID())).toEqual(doBruno);
    });

    it('cada pessoa só alcança os próprios ambientes', async () => {
      const esperado: [Identidade, string[]][] = [
        [ana, ['casa']],
        [bruno, ['sitio']],
        [caio, ['casa', 'sitio']],
        [davi, ['casa']],
        [mia, []],
        [fabio, []],
      ];
      for (const [pessoa, ambientes] of esperado) {
        expect(await meus(pessoa)).toEqual(ambientes);
        expect(await abre(pessoa)).toEqual(ambientes);
      }
    });

    // Cada caso muda uma condição, confere e desfaz.
    const mudar = async (tabela: string, coluna: string, valor: string, onde: string, id: string) => {
      const alterar = (novo: string) =>
        admin.unsafe(`update ${tabela} set ${coluna} = ${novo} where ${onde}`, [id]);
      const [{ antes }] = await admin.unsafe(
        `select quote_nullable(${coluna}) as antes from ${tabela} where ${onde}`,
        [id],
      );
      await alterar(valor);
      return () => alterar(antes);
    };
    it.each([
      ['vínculo inativo bloqueia só aquele ambiente', 'public.workspace_members', 'status', `'inativo'`, ['sitio']],
      ['vínculo apagado bloqueia só aquele ambiente', 'public.workspace_members', 'deleted_at', 'now()', ['sitio']],
      ['vínculo inativo com a companhia bloqueia só aquela', 'public.company_members', 'status', `'inativo'`, ['sitio']],
      ['vínculo apagado com a companhia bloqueia só aquela', 'public.company_members', 'deleted_at', 'now()', ['sitio']],
      ['companhia inativa bloqueia', 'public.companies', 'status', `'inativo'`, ['sitio']],
      ['companhia apagada bloqueia', 'public.companies', 'deleted_at', 'now()', ['sitio']],
      ['ambiente inativo bloqueia', 'public.workspaces', 'status', `'inativo'`, ['sitio']],
      ['ambiente apagado bloqueia', 'public.workspaces', 'deleted_at', 'now()', ['sitio']],
      ['perfil inativo bloqueia tudo', 'public.profiles', 'status', `'inativo'`, []],
      ['perfil apagado bloqueia tudo', 'public.profiles', 'deleted_at', 'now()', []],
      ['sessão encerrada bloqueia tudo', 'private.device_sessions', 'revoked_at', 'now()', []],
      ['aprovação vencida bloqueia tudo', 'private.device_sessions', 'expires_at', `created_at + interval '1 microsecond'`, []],
      ['dispositivo revogado bloqueia tudo', 'private.user_devices', 'revoked_at', 'now()', []],
      ['dispositivo não verificado bloqueia tudo', 'private.user_devices', 'verified_at', 'null', []],
    ])('%s', async (_, tabela, coluna, valor, sobram) => {
      const onde: Record<string, [string, string]> = {
        'public.workspace_members': [`user_id = '${caio.usuarioId}' and workspace_id = $1`, casa],
        'public.workspaces': ['id = $1', casa],
        'public.companies': ['id = $1', familia],
        'public.company_members': [`user_id = '${caio.usuarioId}' and company_id = $1`, familia],
        'public.profiles': ['auth_user_id = $1', caio.usuarioId],
        'private.device_sessions': ['session_id = $1', caio.sessaoId],
        'private.user_devices': ['user_id = $1', caio.usuarioId],
      };
      expect(await abre(caio)).toEqual(['casa', 'sitio']);
      const desfazer = await mudar(tabela, coluna, valor, ...onde[tabela]);
      try {
        expect(await abre(caio)).toEqual(sobram);
        if (coluna !== 'status' || tabela !== 'public.profiles') expect(await meus(caio)).toEqual(sobram);
        // As outras pessoas só perdem o acesso se o próprio ambiente ou a companhia parou.
        const parouTudo = ['public.workspaces', 'public.companies'].includes(tabela);
        expect(await abre(ana)).toEqual(parouTudo ? [] : ['casa']);
      } finally {
        await desfazer();
      }
      expect(await abre(caio)).toEqual(['casa', 'sitio']);
    });

    // T03: a senha certa não basta.
    it('outro login, sem dispositivo aprovado, só lê o próprio perfil e não grava', async () => {
      const semAprovacao = { ...ana, sessaoId: randomUUID() };
      const comSessaoDeBruno = { ...ana, sessaoId: bruno.sessaoId };

      for (const quem of [semAprovacao, comSessaoDeBruno]) {
        expect(await meus(quem)).toEqual([]);
        expect(await abre(quem)).toEqual([]);
        const perfis = await comoUsuario(quem, (r) => r.ler('profiles', ['authUserId']), { conexao: banco });
        expect(perfis).toEqual([{ authUserId: ana.usuarioId }]);
        await expect(
          comoUsuario(quem, (r) => r.alterar('profiles', { nome: 'Outro' }, {}), { conexao: banco }),
        ).rejects.toMatchObject({ codigo: 'sessao_nao_aprovada' });
      }
    });

    it('nenhum filtro faz a consulta sair do ambiente aberto', async () => {
      const tentar = <T>(operacao: (repositorio: Repositorio) => Promise<T>) =>
        noAmbiente(ana, casa, operacao, banco);
      const antes = await linhas(sitio);
      const deFora = { workspaceId: sitio };

      expect(await tentar((r) => r.ler('workspaceMembers', ['userId'], deFora))).toEqual([]);
      expect(await tentar((r) => r.ler('workspaces', ['nome'], { id: sitio }))).toEqual([]);
      expect(await tentar((r) => r.ler('workspaceInvitations', ['id'], deFora))).toEqual([]);
      expect(await tentar((r) => r.alterar('workspaceMembers', { status: 'inativo' }, deFora))).toBe(0);
      expect(await tentar((r) => r.apagar('workspaceMembers', deFora))).toBe(0);
      expect(await tentar((r) => r.alterar('workspaceMembers', { status: 'ativo' }, { userId: bruno.usuarioId }))).toBe(0);
      // Tabela da pessoa não é alcançada de dentro de um ambiente, nem a do ambiente fora dele.
      await expect(tentar((r) => r.ler('deviceSessions', ['id']))).rejects.toThrow('não pode ser alcançada');
      await expect(
        comoUsuario(ana, (r) => r.ler('workspaceMembers', ['userId']), { conexao: banco }),
      ).rejects.toThrow('não pode ser alcançada');
      // Um valor que faltou não vira "sem filtro".
      await expect(
        tentar((r) => r.apagar('workspaceMembers', { userId: undefined })),
      ).rejects.toThrow('sem valor');

      expect([...(await linhas(sitio))]).toEqual([...antes]);
    });

    it('linha criada fica no ambiente aberto, e pedir outro é recusado', async () => {
      const novo = await criarPessoa(admin);
      const criar = (valores: object) =>
        noAmbiente(ana, casa, (r) => r.criar('workspaceMembers', valores as never), banco);

      await expect(criar({ workspaceId: sitio, userId: novo.usuarioId })).rejects.toThrow('vêm do contexto');
      expect(await criar({ userId: novo.usuarioId })).toEqual({ workspaceId: casa, userId: novo.usuarioId });
    });
  });

  describe('administrar os membros do ambiente', () => {
    const pausar = (quem: Identidade, ambiente: string, alvo: Identidade) =>
      noAmbiente(quem, ambiente, (r) => mudarStatusDaPessoa(r, 'workspaceMembers', alvo.usuarioId, 'inativo'), banco);
    const remover = (quem: Identidade, ambiente: string, alvo: Identidade) =>
      noAmbiente(quem, ambiente, (r) => retirarPessoa(r, 'workspaceMembers', alvo.usuarioId), banco);

    it('membro comum, Master sem vínculo e quem é de fora não mudam nada', async () => {
      const antes = [...(await linhas(casa)), ...(await linhas(sitio))];

      for (const acao of [pausar, remover]) {
        await expect(acao(caio, casa, fabio)).rejects.toMatchObject({ codigo: 'sem_permissao' });
        await expect(acao(mia, casa, caio)).rejects.toMatchObject({ codigo: 'ambiente_nao_encontrado' });
        await expect(acao(ana, sitio, caio)).rejects.toMatchObject({ codigo: 'ambiente_nao_encontrado' });
        // Bruno existe, mas não na Casa.
        await expect(acao(ana, casa, bruno)).rejects.toMatchObject({ codigo: 'pessoa_nao_encontrada' });
      }

      expect([...(await linhas(casa)), ...(await linhas(sitio))]).toEqual(antes);
    });

    it('administrador tira e devolve o ambiente de um membro, só na própria companhia', async () => {
      const novo = await criarPessoa(admin);
      for (const [companhia, ambiente] of [[familia, casa], [outra, sitio]]) {
        await admin`insert into public.company_members (company_id, user_id)
                    values (${companhia}, ${novo.usuarioId})`;
        await admin`insert into public.workspace_members (workspace_id, user_id)
                    values (${ambiente}, ${novo.usuarioId})`;
      }

      await pausar(davi, casa, novo);
      expect(await abre(novo)).toEqual(['sitio']);
      await noAmbiente(davi, casa, (r) => mudarStatusDaPessoa(r, 'workspaceMembers', novo.usuarioId, 'ativo'), banco);
      expect(await abre(novo)).toEqual(['casa', 'sitio']);
      await remover(davi, casa, novo);
      expect(await abre(novo)).toEqual(['sitio']);

      const [linha] = await admin`select deleted_by from public.workspace_members
                                  where workspace_id = ${casa} and user_id = ${novo.usuarioId}`;
      expect(linha).toEqual({ deleted_by: davi.usuarioId });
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
      expect(tabelas.length).toBeGreaterThanOrEqual(11);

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
        expect(await resposta.text()).not.toMatch(/workspace|profile|device|audit/i);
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
