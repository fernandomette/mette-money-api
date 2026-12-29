import type { Repositorio } from '../banco/repositorio.ts';
import { ErroDaApi } from '../http/erros.ts';

// Ambientes da companhia aberta por `naCompanhia`.

interface NovoAmbiente {
  nome: string;
  baseCurrency?: 'BRL' | 'USD' | 'EUR';
  timezone?: string;
}

/** Devolve o id do ambiente novo. A companhia vem do que está aberto. */
export async function criarAmbiente(repositorio: Repositorio, novo: NovoAmbiente) {
  repositorio.exigirPapel('administrador');
  const { id } = await repositorio.criar('workspaces', novo);
  if (!id) throw new Error('workspaces: o ambiente foi criado sem devolver o id.');
  return id;
}

/**
 * O administrador ativa e desativa só o ambiente que criou. O que outra pessoa desativou, ou não se sabe
 * quem, veio do Master, e só volta por ele: o painel do Master grava o próprio id em `inativadoPor`,
 * mesmo se o ambiente já estava inativo.
 */
export async function mudarStatusDoAmbiente(
  repositorio: Repositorio,
  ambienteId: string,
  status: 'ativo' | 'inativo',
) {
  repositorio.exigirPapel('administrador');
  const [ambiente] = await repositorio.ler(
    'workspaces',
    ['status', 'createdBy', 'inativadoPor'],
    { id: ambienteId },
    { travar: true },
  );
  if (!ambiente) throw new ErroDaApi(404, 'ambiente_nao_encontrado', 'Ambiente não encontrado.');
  if (ambiente.createdBy !== repositorio.usuarioId) {
    throw new ErroDaApi(403, 'ambiente_de_outra_pessoa', 'Só quem criou o ambiente pode fazer isso.');
  }
  // Também não deixa trocar a origem desativando de novo.
  if (ambiente.status === 'inativo' && ambiente.inativadoPor !== repositorio.usuarioId) {
    throw new ErroDaApi(
      403,
      'ambiente_inativado_pelo_master',
      'Este ambiente foi desativado pela administração do sistema.',
    );
  }
  if (ambiente.status === status) return;
  const inativadoPor = status === 'inativo' ? repositorio.usuarioId : null;
  await repositorio.alterar('workspaces', { status, inativadoPor }, { id: ambienteId });
}
