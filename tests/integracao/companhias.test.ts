import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identidade } from '../../src/autenticacao.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { comoUsuario, naCompanhia, noAmbiente, type Repositorio } from '../../src/banco/repositorio.ts';
import { criarAmbiente as novoAmbiente, mudarStatusDoAmbiente } from '../../src/regras/ambientes.ts';
import { mudarStatusDaPessoa, retirarPessoa } from '../../src/regras/membros.ts';
import { conectarAoBanco, criarAmbiente, criarCompanhia, criarPessoa } from './apoio/banco';

// Card #79 (D36; T33, T34 e T35): o papel é da companhia, e uma companhia não enxerga outra.
//
// | Companhia | Administradores | Membros                          | Ambientes (quem criou)        |
// | familia   | Ana, Davi       | Caio (só a casa), Fábio (nenhum) | casa (Ana), viagens (Davi)    |
// | outra     | Bruno           | Ana (só o sítio)                 | sitio e reserva (Bruno)       |
// | da Mia    | Mia, a Master   |                                  | conta (Mia)                   |
describe('companhias e papéis', () => {
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: Identidade;
  let bruno: Identidade;
  let caio: Identidade;
  let davi: Identidade;
  let fabio: Identidade;
  let mia: Identidade;
  let familia: string;
  let outra: string;
  let daMia: string;
  const ids: Record<string, string> = {};

  // Cada teste começa com companhias novas: o que um muda não afeta o outro.
  const montar = async () => {
    familia = await criarCompanhia(admin, [
      [ana, 'administrador'],
      [davi, 'administrador'],
      [caio, 'membro'],
      [fabio, 'membro'],
    ]);
    outra = await criarCompanhia(admin, [[bruno, 'administrador'], [ana, 'membro']]);
    daMia = await criarCompanhia(admin, [[mia, 'administrador']]);
    ids.casa = await criarAmbiente(admin, familia, ana, [caio]);
    ids.viagens = await criarAmbiente(admin, familia, davi);
    ids.sitio = await criarAmbiente(admin, outra, bruno, [ana]);
    ids.reserva = await criarAmbiente(admin, outra, bruno);
    ids.conta = await criarAmbiente(admin, daMia, mia);
  };

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 2 });
    [ana, bruno, caio, davi, fabio, mia] = await Promise.all(
      Array.from({ length: 6 }, () => criarPessoa(admin)),
    );
    await admin`insert into private.user_privileges (auth_user_id, is_admin) values (${mia.usuarioId}, true)`;
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  const pessoal = <T>(quem: Identidade, operacao: (r: Repositorio) => Promise<T>) =>
    comoUsuario(quem, operacao, { conexao: banco });
  const na = <T>(quem: Identidade, companhia: string, operacao: (r: Repositorio) => Promise<T>) =>
    naCompanhia(quem, companhia, operacao, banco);
  const nomeDe = (id: string) => Object.keys(ids).find((nome) => ids[nome] === id);

  /** Ambientes que a pessoa consegue abrir, tentando todos. A lista dela precisa ser igual. */
  const usa = async (quem: Identidade) => {
    const abertos: string[] = [];
    for (const [nome, id] of Object.entries(ids)) {
      try {
        const linhas = await noAmbiente(quem, id, (r) => r.ler('workspaces', ['id']), banco);
        expect(linhas).toEqual([{ id }]);
        abertos.push(nome);
      } catch (erro) {
        expect(erro).toMatchObject({ codigo: 'ambiente_nao_encontrado' });
      }
    }
    const lista = await pessoal(quem, (r) => r.meusAmbientes());
    expect(lista.flatMap(({ id }) => nomeDe(id) ?? []).sort()).toEqual(abertos.sort());
    return abertos;
  };
  const tudo = async () => [
    ...(await admin`select * from public.workspaces where id in ${admin(Object.values(ids))} order by id`),
    ...(await admin`select * from public.company_members where company_id in ${admin([familia, outra, daMia])}
                    order by company_id, user_id`),
  ];

  it('administrador usa todos os ambientes da companhia; membro, só os liberados', async () => {
    await montar();

    expect(await usa(davi)).toEqual(['casa', 'viagens']);
    // Administradora em uma e membro na outra: tudo da primeira, só o liberado da segunda.
    expect(await usa(ana)).toEqual(['casa', 'sitio', 'viagens']);
    expect(await usa(bruno)).toEqual(['reserva', 'sitio']);
    expect(await usa(caio)).toEqual(['casa']);
    expect(await usa(fabio)).toEqual([]);
    // T35: ser Master não libera nada.
    expect(await usa(mia)).toEqual(['conta']);
  });

  it('cada pessoa lista só as próprias companhias, com o papel em cada uma', async () => {
    await montar();
    const papeis = async (quem: Identidade) => {
      const lista = await pessoal(quem, (r) => r.minhasCompanhias());
      return [familia, outra, daMia].map((id) => lista.find((c) => c.id === id)?.papel);
    };

    expect(await papeis(ana)).toEqual(['administrador', 'membro', undefined]);
    expect(await papeis(bruno)).toEqual([undefined, 'administrador', undefined]);
    expect(await papeis(fabio)).toEqual(['membro', undefined, undefined]);
    expect(await papeis(mia)).toEqual([undefined, undefined, 'administrador']);
    const semAparelho = { ...ana, sessaoId: randomUUID() };
    expect(await pessoal(semAparelho, (r) => r.minhasCompanhias())).toEqual([]);
    await expect(na(semAparelho, familia, async () => {})).rejects.toMatchObject({ codigo: 'sessao_nao_aprovada' });
  });

  it('T33: só o administrador abre a companhia, e nada sai dela', async () => {
    await montar();
    const antes = await tudo();
    let abriu = false;
    const abrir = (quem: Identidade, id: string) => na(quem, id, async () => (abriu = true));

    for (const quem of [bruno, mia]) {
      await expect(abrir(quem, familia)).rejects.toMatchObject({ status: 404, codigo: 'companhia_nao_encontrada' });
    }
    await expect(abrir(ana, randomUUID())).rejects.toMatchObject({ codigo: 'companhia_nao_encontrada' });
    for (const [quem, id] of [[caio, familia], [ana, outra]] as const) {
      await expect(abrir(quem, id)).rejects.toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    expect(abriu).toBe(false);

    const lido = await na(ana, familia, async (r) => ({
      companhias: await r.ler('companies', ['id']),
      ambientes: (await r.ler('workspaces', ['id'])).map(({ id }) => nomeDe(id)).sort(),
      pessoas: (await r.ler('companyMembers', ['userId'])).length,
      deFora: [
        ...(await r.ler('companies', ['id'], { id: outra })),
        ...(await r.ler('workspaces', ['id'], { companyId: outra })),
        ...(await r.ler('companyMembers', ['userId'], { companyId: outra })),
      ],
      alteradas:
        (await r.alterar('workspaces', { status: 'inativo' }, { id: ids.sitio })) +
        (await r.alterar('companyMembers', { status: 'inativo' }, { userId: bruno.usuarioId })) +
        (await r.apagar('companyMembers', { companyId: outra })),
    }));
    expect(lido).toEqual({
      companhias: [{ id: familia }],
      ambientes: ['casa', 'viagens'],
      pessoas: 4,
      deFora: [],
      alteradas: 0,
    });
    // Dado do ambiente não sai pela companhia, nem para o administrador.
    await expect(na(ana, familia, (r) => r.ler('workspaceMembers', ['userId']))).rejects.toThrow(
      'não pode ser alcançada',
    );
    expect(await tudo()).toEqual(antes);
  });

  it('administrador cria ambiente na própria companhia', async () => {
    await montar();
    const id = await na(davi, familia, (r) => novoAmbiente(r, { nome: 'Novo Fictício' }));

    const [linha] = await admin`select company_id, created_by, owner_id, status, base_currency
                                from public.workspaces where id = ${id}`;
    expect(linha).toEqual({
      company_id: familia,
      created_by: davi.usuarioId,
      owner_id: null,
      status: 'ativo',
      base_currency: 'BRL',
    });
    const paraOutra = { nome: 'X', companyId: outra } as never;
    await expect(na(davi, familia, (r) => novoAmbiente(r, paraOutra))).rejects.toThrow('vêm do contexto');
    const levar = { companyId: outra } as never;
    await expect(na(davi, familia, (r) => r.alterar('workspaces', levar, { id }))).rejects.toThrow('não muda');
  });

  describe('ativar e desativar ambiente', () => {
    const mudar = (quem: Identidade, ambiente: string, status: 'ativo' | 'inativo', companhia = familia) =>
      na(quem, companhia, (r) => mudarStatusDoAmbiente(r, ids[ambiente], status));
    const comoEsta = async () =>
      (await admin`select status, inativado_por from public.workspaces where id = ${ids.casa}`)[0];

    it('só quem criou, e o membro perde o acesso na chamada seguinte', async () => {
      await montar();

      await expect(mudar(davi, 'casa', 'inativo')).rejects.toMatchObject({ codigo: 'ambiente_de_outra_pessoa' });
      await mudar(ana, 'casa', 'inativo');
      expect(await comoEsta()).toEqual({ status: 'inativo', inativado_por: ana.usuarioId });
      expect(await usa(caio)).toEqual([]);
      expect(await usa(davi)).toEqual(['viagens']);
      // O administrador ainda vê a linha, para poder reativar.
      expect(await na(ana, familia, (r) => r.ler('workspaces', ['status'], { id: ids.casa }))).toEqual([
        { status: 'inativo' },
      ]);

      await expect(mudar(davi, 'casa', 'ativo')).rejects.toMatchObject({ codigo: 'ambiente_de_outra_pessoa' });
      await mudar(ana, 'casa', 'ativo');
      expect(await comoEsta()).toEqual({ status: 'ativo', inativado_por: null });
      expect(await usa(caio)).toEqual(['casa']);

      await expect(mudar(ana, 'sitio', 'inativo')).rejects.toMatchObject({ codigo: 'ambiente_nao_encontrado' });
    });

    // O painel do Master ainda não existe: aqui, a mudança dele é feita direto no banco.
    it('o que o Master desativou, ou não se sabe quem, o administrador não reativa', async () => {
      await montar();
      for (const autor of [mia.usuarioId, null]) {
        await admin`update public.workspaces set status = 'inativo', inativado_por = ${autor} where id = ${ids.casa}`;

        // Desativar de novo também não troca a origem.
        for (const status of ['ativo', 'inativo'] as const) {
          await expect(mudar(ana, 'casa', status)).rejects.toMatchObject({
            codigo: 'ambiente_inativado_pelo_master',
          });
        }
        expect(await comoEsta()).toEqual({ status: 'inativo', inativado_por: autor });
      }
    });

    it('ambiente sem autor registrado não é do administrador', async () => {
      await montar();
      ids.antigo = await criarAmbiente(admin, familia, null);
      try {
        await expect(mudar(ana, 'antigo', 'inativo')).rejects.toMatchObject({ codigo: 'ambiente_de_outra_pessoa' });
      } finally {
        delete ids.antigo;
      }
    });
  });

  describe('pausar e retirar pessoas da companhia', () => {
    const pausar = (quem: Identidade, alvo: Identidade, status: 'ativo' | 'inativo' = 'inativo') =>
      na(quem, familia, (r) => mudarStatusDaPessoa(r, 'companyMembers', alvo.usuarioId, status));
    const retirar = (quem: Identidade, alvo: Identidade) =>
      na(quem, familia, (r) => retirarPessoa(r, 'companyMembers', alvo.usuarioId));

    it('ninguém pausa ou retira a si mesmo nem alguém de outra companhia', async () => {
      await montar();
      const antes = await tudo();

      for (const acao of [pausar, retirar]) {
        await expect(acao(ana, ana)).rejects.toMatchObject({ codigo: 'proprio_vinculo' });
        const emMaiusculas = { ...ana, usuarioId: ana.usuarioId.toUpperCase() };
        await expect(acao(ana, emMaiusculas)).rejects.toMatchObject({ codigo: 'proprio_vinculo' });
        await expect(acao(ana, bruno)).rejects.toMatchObject({ codigo: 'pessoa_nao_encontrada' });
        await expect(acao(caio, fabio)).rejects.toMatchObject({ codigo: 'sem_permissao' });
        await expect(acao(mia, ana)).rejects.toMatchObject({ codigo: 'companhia_nao_encontrada' });
      }

      expect(await tudo()).toEqual(antes);
    });

    it('administrador pausa, reativa e retira membro e outro administrador', async () => {
      await montar();

      await pausar(davi, caio);
      expect(await usa(caio)).toEqual([]);
      await pausar(davi, caio, 'ativo');
      expect(await usa(caio)).toEqual(['casa']);
      await retirar(davi, caio);
      expect(await usa(caio)).toEqual([]);

      await retirar(davi, ana);
      // Na outra companhia, ela continua.
      expect(await usa(ana)).toEqual(['sitio']);
      await expect(na(ana, familia, async () => {})).rejects.toMatchObject({ codigo: 'companhia_nao_encontrada' });
      // Quem saiu não volta por aqui.
      await expect(pausar(davi, ana, 'ativo')).rejects.toMatchObject({ codigo: 'pessoa_nao_encontrada' });
      const [linha] = await admin`select deleted_by from public.company_members
                                  where company_id = ${familia} and user_id = ${ana.usuarioId}`;
      expect(linha).toEqual({ deleted_by: davi.usuarioId });
    });

    it('companhia sem administrador: os membros continuam nos ambientes liberados, e só neles', async () => {
      await montar();
      await admin`update public.company_members set deleted_at = now()
                  where company_id = ${familia} and role = 'administrador'`;

      expect(await usa(caio)).toEqual(['casa']);
      expect(await usa(davi)).toEqual([]);
    });

    it('administrador que vira membro só usa o que for liberado', async () => {
      await montar();
      await admin`update public.company_members set role = 'membro'
                  where company_id = ${familia} and user_id = ${davi.usuarioId}`;

      expect(await usa(davi)).toEqual([]);
    });

    it('ambiente liberado, sem vínculo com a companhia, não dá acesso', async () => {
      await montar();
      await admin`insert into public.workspace_members (workspace_id, user_id, role)
                  values (${ids.casa}, ${bruno.usuarioId}, 'proprietario')`;

      expect(await usa(bruno)).toEqual(['reserva', 'sitio']);
    });
  });

  it('T33: companhia inativa bloqueia todos os ambientes dela, e só os dela', async () => {
    await montar();
    await admin`update public.companies set status = 'inativo' where id = ${familia}`;

    expect(await usa(ana)).toEqual(['sitio']);
    expect(await usa(caio)).toEqual([]);
    await expect(na(ana, familia, async () => {})).rejects.toMatchObject({ codigo: 'companhia_nao_encontrada' });
  });
});
