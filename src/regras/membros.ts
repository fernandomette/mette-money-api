import type { Repositorio } from '../banco/repositorio.ts';
import { ErroDaApi } from '../http/erros.ts';

// Pausar e remover pessoas do ambiente aberto. Papel, ambiente e pessoa do vínculo não mudam por aqui.

export async function mudarStatusDoMembro(
  repositorio: Repositorio,
  userId: string,
  status: 'ativo' | 'inativo',
) {
  await exigirMembroAdministravel(repositorio, userId);
  await repositorio.alterar('workspaceMembers', { status }, { userId });
}

export async function removerMembro(repositorio: Repositorio, userId: string) {
  await exigirMembroAdministravel(repositorio, userId);
  await repositorio.apagar('workspaceMembers', { userId });
}

async function exigirMembroAdministravel(repositorio: Repositorio, userId: string) {
  repositorio.exigirPapel('admin', 'proprietario');
  const [membro] = await repositorio.ler(
    'workspaceMembers',
    ['userId', 'role'],
    { userId },
    { travar: true },
  );
  if (!membro) throw new ErroDaApi(404, 'membro_nao_encontrado', 'Pessoa não encontrada.');
  // O vínculo do proprietário só muda por transferência de posse.
  if (membro.role === 'proprietario') {
    throw new ErroDaApi(409, 'membro_proprietario', 'O proprietário não pode ser pausado nem removido.');
  }
  if (membro.userId === repositorio.usuarioId) {
    throw new ErroDaApi(409, 'proprio_vinculo', 'Você não pode pausar nem remover a si mesmo.');
  }
}
