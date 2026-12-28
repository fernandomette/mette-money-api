import { eq, sql as trecho } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { identificar } from '../../src/autenticacao.ts';
import { comoUsuario } from '../../src/banco/como-usuario.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { auditLogs, profiles } from '../../src/banco/tabelas.ts';
import { rota } from '../../src/http/rota.ts';
import { aprovarSessao, conectarAoBanco, sessaoAprovada } from './apoio/banco';
import { criarUsuarioFicticio, entrarComo, type UsuarioFicticio } from './apoio/usuarios';

const PERMISSAO_NEGADA = { cause: { code: '42501' } };

// D35 pelo caminho verdadeiro: login, rota, transação do Drizzle, `app_backend` e gatilhos.
describe('autoria e auditoria pelo backend', () => {
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;
  let token: string;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    ana = await criarUsuarioFicticio();
    bruno = await criarUsuarioFicticio();
    await admin`insert into public.profiles (auth_user_id, nome)
                values (${ana.id}, 'Ana Fictícia'), (${bruno.id}, 'Bruno Fictício')`;
    const { data } = await (await entrarComo(ana)).auth.getSession();
    token = data.session!.access_token;
    const { sessaoId } = await identificar(chamada(), crypto.randomUUID());
    await aprovarSessao(admin, ana.id, sessaoId);
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  const chamada = () =>
    new Request('http://127.0.0.1/api/teste', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });

  // Ainda não existe rota que grava. Esta é montada com as mesmas peças que as próximas usarão.
  const chamar = (operacao: Parameters<typeof comoUsuario>[1]) =>
    rota('POST', async (req, requestId) => {
      await comoUsuario(await identificar(req, requestId), operacao, banco);
      return {};
    })(chamada());

  it('alterar pela rota registra autor e request_id na linha e na auditoria', async () => {
    const resposta = await chamar((tx) => tx.update(profiles).set({ nome: 'Ana Alterada' }));

    expect(resposta.status).toBe(200);
    const [linha] = await admin`select created_by, updated_by from public.profiles
                                where auth_user_id = ${ana.id}`;
    // Quem criou foi a preparação do teste, sem usuário.
    expect(linha).toEqual({ created_by: null, updated_by: ana.id });

    const registros = await admin`
      select actor_id, db_role, entidade, acao, campos, antes, depois, request_id
      from private.audit_logs where entidade_id = ${ana.id} and acao <> 'criar'`;
    expect([...registros]).toEqual([
      {
        actor_id: ana.id,
        db_role: 'app_backend',
        entidade: 'profiles',
        acao: 'alterar',
        // O nome é dado pessoal: a auditoria diz que mudou, sem guardar o valor.
        campos: ['nome'],
        antes: { status: 'ativo' },
        depois: { status: 'ativo' },
        request_id: resposta.headers.get('x-request-id'),
      },
    ]);
  });

  it('o backend não consegue escolher o autor, apagar nem mexer na auditoria', async () => {
    const identidade = await identificar(chamada(), crypto.randomUUID());
    const tentar = (operacao: Parameters<typeof comoUsuario>[1]) =>
      expect(comoUsuario(identidade, operacao, banco)).rejects.toMatchObject(PERMISSAO_NEGADA);

    await tentar((tx) => tx.update(profiles).set({ updatedBy: bruno.id }));
    await tentar((tx) => tx.update(profiles).set({ deletedAt: new Date() }));
    await tentar((tx) => tx.delete(profiles).where(eq(profiles.authUserId, ana.id)));
    await tentar((tx) => tx.execute(trecho`truncate public.profiles cascade`));
    await tentar((tx) => tx.select().from(auditLogs));
    await tentar((tx) => tx.execute(trecho`set local session_replication_role = replica`));
    await tentar((tx) => tx.execute(trecho`alter table public.profiles disable trigger all`));
  });

  it('operação desfeita não deixa registro', async () => {
    const contar = async () =>
      (await admin`select count(*)::int as total from private.audit_logs where entidade_id = ${ana.id}`)[0].total;
    const antes = await contar();

    const falha = comoUsuario(
      await sessaoAprovada(admin, ana.id),
      async (tx) => {
        const alteradas = await tx.update(profiles).set({ nome: 'Pela Metade' }).returning();
        expect(alteradas).toHaveLength(1);
        throw new Error('falha no meio');
      },
      banco,
    );

    await expect(falha).rejects.toThrow('falha no meio');
    expect(await contar()).toBe(antes);
  });
});
