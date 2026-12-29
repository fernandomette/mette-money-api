import type { Repositorio } from '../banco/repositorio.ts';
import { ErroDaApi } from '../http/erros.ts';

// Pausar e retirar pessoas. O mesmo vale nos dois casos, conforme o que estiver aberto:
//
// * companhia (`naCompanhia`): a pessoa perde todos os ambientes dela. Serve para administrador e membro.
// * ambiente (`noAmbiente`): o membro perde só aquele ambiente.
//
// Papel e pessoa do vínculo não mudam por aqui.

type Vinculo = 'companyMembers' | 'workspaceMembers';

export async function mudarStatusDaPessoa(
  repositorio: Repositorio,
  vinculo: Vinculo,
  userId: string,
  status: 'ativo' | 'inativo',
) {
  await exigirPessoaAdministravel(repositorio, vinculo, userId);
  await repositorio.alterar(vinculo, { status }, { userId });
}

export async function retirarPessoa(repositorio: Repositorio, vinculo: Vinculo, userId: string) {
  await exigirPessoaAdministravel(repositorio, vinculo, userId);
  await repositorio.apagar(vinculo, { userId });
}

async function exigirPessoaAdministravel(repositorio: Repositorio, vinculo: Vinculo, userId: string) {
  repositorio.exigirPapel('administrador');
  const [pessoa] = await repositorio.ler(vinculo, ['userId'], { userId }, { travar: true });
  if (!pessoa) throw new ErroDaApi(404, 'pessoa_nao_encontrada', 'Pessoa não encontrada.');
  // Compara o id que veio do banco: o do pedido pode chegar em maiúsculas.
  if (pessoa.userId === repositorio.usuarioId) {
    throw new ErroDaApi(409, 'proprio_vinculo', 'Você não pode pausar nem retirar a si mesmo.');
  }
}
