import { randomUUID } from 'node:crypto';
import { and, eq, sql as trecho } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identidade } from '../../src/autenticacao.ts';
import { comoUsuario } from '../../src/banco/como-usuario.ts';
import { type Banco, criarBanco, type Transacao } from '../../src/banco/conexao.ts';
import { companies, companyMembers, workspaceMembers, workspaces } from '../../src/banco/tabelas.ts';
import { conectarAoBanco, sessaoAprovada } from './apoio/banco';
import { criarUsuarioFicticio, type UsuarioFicticio } from './apoio/usuarios';

const PERMISSAO_NEGADA = '42501';

// Card #79 (D36), pelo mesmo caminho das rotas: Drizzle, `comoUsuario` e `app_backend`. Todos os casos
// estão em supabase/tests/companhias_e_papeis.test.sql; aqui ficam os que passam pelo backend.
describe('companhias e papéis', () => {
  const familia = randomUUID();
  const outra = randomUUID();
  const sitio = randomUUID();
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;
  let caio: UsuarioFicticio;
  let mia: UsuarioFicticio;
  /** Criados pela Ana, pelo backend. */
  let casa: string;
  let viagens: string;
  const sessoes = new Map<string, Identidade>();

  const como = <T>(pessoa: UsuarioFicticio, operacao: (tx: Transacao) => Promise<T>) =>
    comoUsuario(sessoes.get(pessoa.id)!, operacao, banco);

  // O `insert` do Drizzle cita todas as colunas da tabela, inclusive as que o backend não pode gravar.
  const criarAmbiente = (pessoa: UsuarioFicticio, companhia: string, nome: string) =>
    como(pessoa, async (tx) => {
      const [linha] = await tx.execute<{ id: string }>(
        trecho`insert into workspaces (company_id, nome) values (${companhia}, ${nome}) returning id`,
      );
      return linha.id;
    });

  const mudarSituacao = (pessoa: UsuarioFicticio, id: string, status: 'ativo' | 'inativo') =>
    como(pessoa, (tx) =>
      tx
        .update(workspaces)
        .set({ status })
        .where(eq(workspaces.id, id))
        .returning({ por: workspaces.inativadoPor, peloMaster: workspaces.inativadoPeloMaster }),
    );

  /** Tudo o que a pessoa enxerga, sem nenhum filtro. */
  const enxerga = (pessoa: UsuarioFicticio) =>
    como(pessoa, async (tx) => ({
      companhias: (await tx.select().from(companies)).map((linha) => linha.id).sort(),
      ambientes: (await tx.select().from(workspaces)).map((linha) => linha.id).sort(),
      pessoas: (await tx.select().from(companyMembers))
        .map((linha) => `${linha.companyId}/${linha.userId}`)
        .sort(),
    }));

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    [ana, bruno, caio, mia] = await Promise.all([
      criarUsuarioFicticio(),
      criarUsuarioFicticio(),
      criarUsuarioFicticio(),
      criarUsuarioFicticio(),
    ]);
    await admin.begin(async (tx) => {
      for (const { id } of [ana, bruno, caio, mia]) {
        await tx`insert into public.profiles (auth_user_id, nome) values (${id}, 'Pessoa Fictícia')`;
      }
      await tx`insert into private.user_privileges (auth_user_id, is_admin) values (${mia.id}, true)`;
      await tx`insert into public.companies (id, nome) values
        (${familia}, 'Família Fictícia'), (${outra}, 'Outra Fictícia')`;
      // A Ana administra a primeira e é só membro da segunda.
      await tx`insert into public.company_members (company_id, user_id, role) values
        (${familia}, ${ana.id}, 'administrador'), (${familia}, ${caio.id}, 'membro'),
        (${outra}, ${bruno.id}, 'administrador'), (${outra}, ${ana.id}, 'membro')`;
      await tx`insert into public.workspaces (id, nome, company_id) values (${sitio}, 'Sítio Fictício', ${outra})`;
    });
    for (const { id } of [ana, bruno, caio, mia]) sessoes.set(id, await sessaoAprovada(admin, id));
    casa = await criarAmbiente(ana, familia, 'Casa Fictícia');
    viagens = await criarAmbiente(ana, familia, 'Viagens Fictícias');
    await admin`insert into public.workspace_members (workspace_id, user_id) values (${casa}, ${caio.id})`;
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  // T33 e T34
  it('sem filtro, cada um só enxerga o que o papel dele permite', async () => {
    expect(await enxerga(ana)).toEqual({
      companhias: [familia, outra].sort(),
      ambientes: [casa, viagens].sort(),
      pessoas: [`${familia}/${ana.id}`, `${familia}/${caio.id}`, `${outra}/${ana.id}`].sort(),
    });
    expect(await enxerga(bruno)).toEqual({
      companhias: [outra],
      ambientes: [sitio],
      pessoas: [`${outra}/${ana.id}`, `${outra}/${bruno.id}`].sort(),
    });
    expect(await enxerga(caio)).toEqual({
      companhias: [familia],
      ambientes: [casa],
      pessoas: [`${familia}/${caio.id}`],
    });
    // T35: ser Master não mostra nada de companhia alheia.
    expect(await enxerga(mia)).toEqual({ companhias: [], ambientes: [], pessoas: [] });
  });

  it('só administrador da companhia cria ambiente nela', async () => {
    for (const [pessoa, companhia] of [
      [bruno, familia],
      [ana, outra],
      [caio, familia],
      [mia, familia],
    ] as const) {
      await expect(criarAmbiente(pessoa, companhia, 'Invasor')).rejects.toMatchObject({
        cause: { code: PERMISSAO_NEGADA },
      });
    }
  });

  it('o insert do Drizzle é recusado, porque cita colunas que são do banco', async () => {
    const criar = como(ana, (tx) =>
      tx.insert(workspaces).values({ companyId: familia, nome: 'Pelo Drizzle' }),
    );
    await expect(criar).rejects.toMatchObject({ cause: { code: PERMISSAO_NEGADA } });
  });

  it('Bruno não altera vínculo nem ambiente da companhia da Ana', async () => {
    const alteradas = await como(bruno, async (tx) => [
      ...(await tx
        .update(companyMembers)
        .set({ status: 'inativo' })
        .where(eq(companyMembers.companyId, familia))
        .returning()),
      ...(await tx.update(workspaces).set({ status: 'inativo' }).where(eq(workspaces.id, casa)).returning()),
      ...(await tx
        .update(workspaceMembers)
        .set({ deletedAt: new Date() })
        .where(eq(workspaceMembers.workspaceId, casa))
        .returning()),
    ]);
    expect(alteradas).toEqual([]);
  });

  it('quem criou desativa e reativa; depois do Master, só o Master', async () => {
    expect(await mudarSituacao(ana, casa, 'inativo')).toEqual([{ por: ana.id, peloMaster: false }]);
    expect((await enxerga(caio)).ambientes).toEqual([]);
    expect(await mudarSituacao(ana, casa, 'ativo')).toEqual([{ por: null, peloMaster: false }]);
    expect((await enxerga(caio)).ambientes).toEqual([casa]);

    // O painel do Master ainda não existe: a mudança dele é feita direto no banco, em nome dele.
    const peloMaster = (status: string) =>
      admin.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: mia.id })}, true)`;
        await tx`update public.workspaces set status = ${status} where id = ${casa}`;
      });
    await peloMaster('inativo');
    await expect(mudarSituacao(ana, casa, 'ativo')).rejects.toMatchObject({
      cause: { code: PERMISSAO_NEGADA, message: 'ambiente_inativado_pelo_master' },
    });
    await peloMaster('ativo');
    expect((await enxerga(caio)).ambientes).toEqual([casa]);
  });

  it('companhia inativa bloqueia tudo dela na chamada seguinte', async () => {
    await admin`update public.companies set status = 'inativo' where id = ${familia}`;
    try {
      expect(await enxerga(ana)).toEqual({
        companhias: [outra],
        ambientes: [],
        pessoas: [`${outra}/${ana.id}`],
      });
      expect(await enxerga(caio)).toEqual({ companhias: [], ambientes: [], pessoas: [] });
    } finally {
      await admin`update public.companies set status = 'ativo' where id = ${familia}`;
    }
  });

  // Por último: deixa a companhia sem administrador.
  it('a última administradora sai, e o membro continua só no ambiente liberado', async () => {
    const sair = () =>
      como(ana, (tx) =>
        tx
          .update(companyMembers)
          .set({ deletedAt: new Date() })
          .where(and(eq(companyMembers.companyId, familia), eq(companyMembers.userId, ana.id)))
          .returning({ por: companyMembers.deletedBy }),
      );
    expect(await sair()).toEqual([{ por: ana.id }]);
    expect(await sair()).toEqual([]);

    expect((await enxerga(ana)).companhias).toEqual([outra]);
    expect(await enxerga(caio)).toEqual({
      companhias: [familia],
      ambientes: [casa],
      pessoas: [`${familia}/${caio.id}`],
    });
  });
});
