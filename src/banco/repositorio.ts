// O único caminho até o banco (D38). Rotas e regras recebem um `Repositorio` e nunca a transação: por
// isso nenhuma consulta escapa do filtro, e nenhuma gravação fica sem autor nem auditoria.

import { and, eq, getTableName, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Identidade } from '../autenticacao.ts';
import { lerConfiguracao } from '../config.ts';
import { ErroDaApi } from '../http/erros.ts';
import {
  ambientesLiberados,
  companhiaDoAmbienteAtivo,
  companhiasLiberadas,
  ehMaster,
  type Papel,
  sessaoAprovada,
  situacaoDaConta,
} from './acesso.ts';
import { type Banco, criarBanco, type Transacao } from './conexao.ts';
import { type Coluna, type Linha, type NomeDaTabela, REGRAS } from './regras-das-tabelas.ts';
import * as tabelas from './tabelas.ts';

export type { Papel };

/** A hora do banco, para gravar em uma coluna de data. */
export const AGORA = sql`now()`;

type Controle =
  | 'createdAt'
  | 'updatedAt'
  | 'deletedAt'
  | 'createdBy'
  | 'updatedBy'
  | 'deletedBy';
const CONTROLE: string[] = [
  'createdAt',
  'updatedAt',
  'deletedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
] satisfies Controle[];

/** Sem o ambiente e a companhia: eles vêm do que está aberto. */
type ParaCriar<N extends NomeDaTabela> = Omit<
  (typeof tabelas)[N]['$inferInsert'],
  Controle | 'workspaceId' | 'companyId'
>;
/** Coluna de data também aceita `AGORA`. */
type ParaAlterar<N extends NomeDaTabela> = {
  [C in Exclude<keyof Linha<N>, Controle>]?: Linha<N>[C] | (Date extends Linha<N>[C] ? SQL : never);
};
/** Só igualdade. `null` procura a coluna vazia. */
type Filtro<N extends NomeDaTabela> = Partial<Linha<N>>;

/** O que está aberto: um ambiente ou uma companhia inteira. Sem isto, só o que é da própria pessoa. */
interface Contexto {
  tipo: 'ambiente' | 'companhia';
  id: string;
  papel?: Papel;
}

export class Repositorio {
  readonly #tx: Transacao;
  readonly #quem: Identidade;
  readonly #podeGravar: boolean;
  readonly #contexto: Contexto | undefined;

  constructor(tx: Transacao, quem: Identidade, podeGravar: boolean, contexto?: Contexto) {
    this.#tx = tx;
    this.#quem = quem;
    this.#podeGravar = podeGravar;
    this.#contexto = contexto;
  }

  /** Quem está agindo, segundo o login conferido. */
  get usuarioId() {
    return this.#quem.usuarioId;
  }

  /** Ser Master não dá acesso a nada: serve para recusar o que ele não pode fazer. */
  souMaster() {
    return ehMaster(this.#tx, this.#quem);
  }

  /** Recusa quem não tem um destes papéis na companhia do que está aberto. */
  exigirPapel(...papeis: Papel[]) {
    if (!this.#contexto?.papel || !papeis.includes(this.#contexto.papel)) throw semPermissao();
  }

  /** Lista "minhas companhias", com o papel em cada uma. Vazia enquanto o aparelho não for aprovado. */
  async minhasCompanhias() {
    if (!(await sessaoAprovada(this.#tx, this.#quem))) return [];
    return companhiasLiberadas(this.#tx, this.#quem);
  }

  /** Lista "meus ambientes", de todas as companhias. Vazia enquanto o aparelho não for aprovado. */
  async meusAmbientes() {
    if (!(await sessaoAprovada(this.#tx, this.#quem))) return [];
    return ambientesLiberados(this.#tx, this.#quem);
  }

  /**
   * Linhas não apagadas do ambiente ou da companhia que está aberta ou, sem isso, da própria pessoa. `travar` segura as linhas
   * até o fim da transação: use antes de decidir com base no que leu.
   */
  async ler<N extends NomeDaTabela, C extends Coluna<N>>(
    nome: N,
    colunas: C[],
    filtro: Filtro<N> = {},
    { travar = false } = {},
  ): Promise<Pick<Linha<N>, C>[]> {
    const consulta = this.#tx
      .select(escolher(nome, colunas))
      .from(tabela(nome))
      .where(this.#alcance(nome, filtro));
    return (await (travar ? consulta.for('update') : consulta)) as Pick<Linha<N>, C>[];
  }

  /**
   * Cria uma linha no ambiente ou na companhia que está aberta, e devolve a chave dela. A quem a linha
   * pertence vem do contexto, nunca dos valores.
   */
  async criar<N extends NomeDaTabela>(nome: N, valores: ParaCriar<N>): Promise<Partial<Linha<N>>> {
    this.#exigirGravacao();
    recusarControle(valores);
    const { chave, auditar, ambiente, companhia } = REGRAS[nome];
    const dono = this.#contexto && REGRAS[nome][this.#contexto.tipo];
    if (!this.#contexto || !dono) {
      throw new Error(`${nome}: só se cria linha dentro de um ambiente ou companhia.`);
    }
    if ([ambiente, companhia].some((parte) => parte && parte in valores)) {
      throw new Error(`${nome}: o ambiente e a companhia vêm do contexto.`);
    }
    const [criada] = await this.#tx
      .insert(tabela(nome))
      .values({
        ...valores,
        [dono]: this.#contexto.id,
        createdBy: this.#quem.usuarioId,
        updatedBy: this.#quem.usuarioId,
      })
      .returning(escolher(nome, [...chave, ...auditar]));
    await this.#registrar(nome, 'criar', criada);
    return Object.fromEntries(chave.map((parte) => [parte, criada[parte]])) as Partial<Linha<N>>;
  }

  /** Altera as linhas alcançadas pelo filtro e devolve quantas foram. A chave, o ambiente e a companhia não mudam. */
  async alterar<N extends NomeDaTabela>(nome: N, valores: ParaAlterar<N>, filtro: Filtro<N>) {
    recusarControle(valores);
    const { chave, ambiente, companhia } = REGRAS[nome];
    const fixas: (string | undefined)[] = [...chave, ambiente, companhia];
    const fixa = Object.keys(valores).find((parte) => fixas.includes(parte));
    if (fixa) throw new Error(`${nome}: ${fixa} não muda depois de criada.`);
    return this.#gravar(nome, 'alterar', valores, filtro);
  }

  /** Exclusão lógica (D35): a linha some das consultas e não volta por aqui. */
  async apagar<N extends NomeDaTabela>(nome: N, filtro: Filtro<N>) {
    const valores = { deletedAt: AGORA, deletedBy: this.#quem.usuarioId };
    return this.#gravar(nome, 'apagar', valores, filtro);
  }

  /**
   * Abre o ambiente e a companhia de um convite que esta pessoa acabou de aceitar, para criar os vínculos
   * dela. O convite é conferido aqui, no banco: `undefined` se ele não for dela, não estiver aceito ou se
   * o ambiente ou a companhia não estiverem ativos.
   */
  async abrirPeloConvite(conviteId: string) {
    const [convite] = await this.ler('workspaceInvitations', ['workspaceId'], {
      id: conviteId,
      status: 'aceito',
    });
    const companhiaId = convite && (await companhiaDoAmbienteAtivo(this.#tx, convite.workspaceId));
    if (!companhiaId) return undefined;
    const abrir = (tipo: Contexto['tipo'], id: string) =>
      new Repositorio(this.#tx, this.#quem, this.#podeGravar, { tipo, id });
    return {
      ambiente: abrir('ambiente', convite.workspaceId),
      companhia: abrir('companhia', companhiaId),
    };
  }

  #exigirGravacao() {
    if (!this.#podeGravar) throw sessaoNaoAprovada();
  }

  /** O filtro pedido, mais o que esta pessoa alcança, menos o que foi apagado. */
  #alcance<N extends NomeDaTabela>(nome: N, filtro: Filtro<N>): SQL {
    let alcance: object | undefined;
    if (this.#contexto) {
      const dono = REGRAS[nome][this.#contexto.tipo];
      alcance = dono && { [dono]: this.#contexto.id };
    } else {
      alcance = REGRAS[nome].pessoa?.(this.#quem);
    }
    if (!alcance) throw new Error(`${nome} não pode ser alcançada deste contexto.`);
    return and(
      ...igualdades(nome, alcance),
      ...igualdades(nome, filtro),
      isNull(coluna(nome, 'deletedAt')),
    )!;
  }

  async #gravar(
    nome: NomeDaTabela,
    acao: 'alterar' | 'apagar',
    valores: object,
    filtro: object,
  ): Promise<number> {
    this.#exigirGravacao();
    const { chave, auditar } = REGRAS[nome] as { chave: string[]; auditar: string[] };
    const colunas = escolher(nome, [...chave, ...auditar, ...Object.keys(valores)]);
    // Trava antes de comparar: o "antes" da auditoria é o que esta alteração de fato mudou.
    const linhas = await this.#tx
      .select(colunas)
      .from(tabela(nome))
      .where(this.#alcance(nome, filtro))
      .for('update');
    for (const antes of linhas) {
      const [depois] = await this.#tx
        .update(tabela(nome))
        .set({ ...valores, updatedBy: this.#quem.usuarioId })
        .where(and(...chave.map((parte) => eq(coluna(nome, parte), antes[parte]))))
        .returning(colunas);
      await this.#registrar(nome, acao, depois, antes);
    }
    return linhas.length;
  }

  /** Na mesma transação da mudança: ou entram as duas, ou nenhuma. */
  async #registrar(
    nome: NomeDaTabela,
    acao: 'criar' | 'alterar' | 'apagar',
    depois: Record<string, unknown>,
    antes?: Record<string, unknown>,
  ) {
    const { chave, auditar } = REGRAS[nome] as { chave: string[]; auditar: string[] };
    const noBanco = (parte: string) => coluna(nome, parte).name;
    const permitidos = (linha: Record<string, unknown>) =>
      Object.fromEntries(auditar.map((parte) => [noBanco(parte), emTexto(linha[parte])]));

    await this.#tx.insert(tabelas.auditLogs).values({
      actorId: this.#quem.usuarioId,
      dbRole: sql`session_user`,
      entidade: getTableName(tabela(nome)),
      entidadeId: chave.map((parte) => String(depois[parte])).join('/'),
      acao,
      campos:
        antes &&
        Object.keys(depois)
          .filter((parte) => emTexto(antes[parte]) !== emTexto(depois[parte]))
          .map(noBanco)
          .sort(),
      antes: antes && permitidos(antes),
      depois: permitidos(depois),
      requestId: this.#quem.requestId,
    });
  }
}

/** Data e hash viram texto, para comparar e para caber no JSON. */
function emTexto(valor: unknown) {
  if (valor instanceof Date) return valor.toISOString();
  if (Buffer.isBuffer(valor)) return valor.toString('hex');
  if (typeof valor === 'bigint') return valor.toString();
  return valor;
}

const tabela = (nome: NomeDaTabela) => tabelas[nome] as PgTable;

function coluna(nome: NomeDaTabela, parte: string) {
  const achada = (tabelas[nome] as unknown as Record<string, PgColumn>)[parte];
  if (!achada) throw new Error(`${nome} não tem a coluna ${parte}.`);
  return achada;
}

const escolher = (nome: NomeDaTabela, colunas: string[]) =>
  Object.fromEntries(colunas.map((parte) => [parte, coluna(nome, parte)]));

function igualdades(nome: NomeDaTabela, filtro: object) {
  return Object.entries(filtro).map(([parte, valor]) => {
    // Um valor que faltou não pode virar "sem filtro".
    if (valor === undefined) throw new Error(`${nome}: filtro ${parte} sem valor.`);
    return valor === null ? isNull(coluna(nome, parte)) : eq(coluna(nome, parte), valor);
  });
}

/** O tipo já impede; isto cobre valor montado com `as` ou vindo de fora. */
function recusarControle(valores: object) {
  const proibida = Object.keys(valores).find((parte) => CONTROLE.includes(parte));
  if (proibida) throw new Error(`${proibida} é preenchida pelo repositório.`);
}

const semPermissao = () =>
  new ErroDaApi(403, 'sem_permissao', 'Você não tem permissão para fazer isso.');

const sessaoNaoAprovada = () =>
  new ErroDaApi(403, 'sessao_nao_aprovada', 'Confirme este aparelho para continuar.');

// ---------------------------------------------------------------------------
// Entradas: as rotas começam por uma destas três
// ---------------------------------------------------------------------------

let banco: Banco | undefined;

/** Uma conexão por processo, aberta só quando a primeira rota precisa dela. */
const bancoDoBackend = () => (banco ??= criarBanco(lerConfiguracao().DATABASE_URL));

interface Opcoes {
  /** Só para o que acontece antes de o aparelho ser aprovado, como aceitar convite e sair da conta. */
  gravarSemAparelho?: boolean;
  /** Só para sair da conta: quem foi inativado também precisa conseguir. */
  aceitarContaInativa?: boolean;
  conexao?: Banco;
}

/**
 * Abre a transação em nome da pessoa: alcança só o que é dela. Lê sem aparelho aprovado, porque o
 * cadastro e a aprovação do aparelho dependem disso, mas só grava com ele. Se algo falhar, tudo é
 * desfeito.
 *
 * Conta inativa para aqui, mesmo com login ainda válido: 403 `conta_inativa`, e o app deve encerrar a
 * sessão. Sem perfil, segue: é quem ainda está no cadastro.
 */
export function comoUsuario<T>(
  quem: Identidade,
  operacao: (repositorio: Repositorio) => Promise<T>,
  { gravarSemAparelho = false, aceitarContaInativa = false, conexao }: Opcoes = {},
): Promise<T> {
  return (conexao ?? bancoDoBackend()).transaction(async (tx) => {
    if (!aceitarContaInativa) await recusarContaInativa(tx, quem);
    const podeGravar = gravarSemAparelho || (await sessaoAprovada(tx, quem));
    return operacao(new Repositorio(tx, quem, podeGravar));
  });
}

/**
 * Abre a transação dentro de um ambiente: alcança só as linhas dele. O `ambienteId` pode vir do pedido,
 * porque só vale depois de conferido. Ambiente de outra pessoa responde igual a um que não existe.
 */
export function noAmbiente<T>(
  quem: Identidade,
  ambienteId: string,
  operacao: (repositorio: Repositorio) => Promise<T>,
  conexao?: Banco,
): Promise<T> {
  return (conexao ?? bancoDoBackend()).transaction(async (tx) => {
    await exigirAcesso(tx, quem);
    const [ambiente] = await ambientesLiberados(tx, quem, ambienteId);
    if (!ambiente) throw new ErroDaApi(404, 'ambiente_nao_encontrado', 'Ambiente não encontrado.');
    return operacao(new Repositorio(tx, quem, true, { ...ambiente, tipo: 'ambiente' }));
  });
}

/**
 * Abre a transação dentro de uma companhia, só para quem é administrador dela: alcança todos os ambientes,
 * inclusive os inativos, e todas as pessoas, mas nenhum dado financeiro, que é sempre do ambiente. O
 * membro usa `minhasCompanhias` e `meusAmbientes`. Companhia de outra pessoa responde igual a uma que não
 * existe.
 */
export function naCompanhia<T>(
  quem: Identidade,
  companhiaId: string,
  operacao: (repositorio: Repositorio) => Promise<T>,
  conexao?: Banco,
): Promise<T> {
  return (conexao ?? bancoDoBackend()).transaction(async (tx) => {
    await exigirAcesso(tx, quem);
    const [companhia] = await companhiasLiberadas(tx, quem, companhiaId);
    if (!companhia) {
      throw new ErroDaApi(404, 'companhia_nao_encontrada', 'Companhia não encontrada.');
    }
    if (companhia.papel !== 'administrador') throw semPermissao();
    return operacao(new Repositorio(tx, quem, true, { ...companhia, tipo: 'companhia' }));
  });
}

async function exigirAcesso(tx: Transacao, quem: Identidade) {
  await recusarContaInativa(tx, quem);
  if (!(await sessaoAprovada(tx, quem))) throw sessaoNaoAprovada();
}

async function recusarContaInativa(tx: Transacao, quem: Identidade) {
  if ((await situacaoDaConta(tx, quem)) === 'inativo') {
    throw new ErroDaApi(403, 'conta_inativa', 'Sua conta está inativa. Fale com a administração.');
  }
}
