import { sql as trecho } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Identidade } from '../../src/autenticacao.ts';
import { type Banco, criarBanco } from '../../src/banco/conexao.ts';
import { comoUsuario, noAmbiente, type Repositorio } from '../../src/banco/repositorio.ts';
import { auditLogs, companyMembers, securityEvents, workspaceMembers } from '../../src/banco/tabelas.ts';
import { conectarAoBanco, criarAmbiente, criarCompanhia, criarPessoa, esperarTrava } from './apoio/banco';

const PERMISSAO_NEGADA = { cause: { code: '42501' } };

// D35 e D38: datas, autores e auditoria são preenchidos pelo repositório, na transação da mudança.
describe('autoria e auditoria pelo repositório', () => {
  let admin: ReturnType<typeof conectarAoBanco>;
  let banco: Banco;
  let ana: Identidade;
  let bruno: Identidade;
  let casa: string;

  beforeAll(async () => {
    admin = conectarAoBanco();
    banco = criarBanco(inject('backendUrl'), { max: 1 });
    [ana, bruno] = await Promise.all([criarPessoa(admin), criarPessoa(admin)]);
    const familia = await criarCompanhia(admin, [[ana, 'administrador'], [bruno, 'membro']]);
    casa = await criarAmbiente(admin, familia, ana, [bruno]);
  });

  afterAll(async () => {
    await banco.$client.end();
    await admin.end();
  });

  const registros = async (entidadeId: string) => [
    ...(await admin`
      select actor_id, db_role, entidade, acao, campos, antes, depois, request_id
      from private.audit_logs where entidade_id = ${entidadeId} order by created_at`),
  ];

  it('alterar registra autor, data e request_id, sem guardar dado pessoal', async () => {
    await admin`update public.profiles set created_at = '2020-01-01', updated_at = '2020-01-01'
                where auth_user_id = ${ana.usuarioId}`;

    const alteradas = await comoUsuario(
      ana,
      (repositorio) => repositorio.alterar('profiles', { nome: 'Ana Alterada' }, {}),
      { conexao: banco },
    );

    expect(alteradas).toBe(1);
    const [linha] = await admin`
      select nome, created_by, updated_by, created_at = '2020-01-01' as criacao_igual,
        updated_at > now() - interval '1 minute' as agora
      from public.profiles where auth_user_id = ${ana.usuarioId}`;
    // Quem criou foi a preparação do teste, direto no banco.
    expect(linha).toEqual({
      nome: 'Ana Alterada',
      created_by: null,
      updated_by: ana.usuarioId,
      criacao_igual: true,
      agora: true,
    });
    expect(await registros(ana.usuarioId)).toEqual([
      {
        actor_id: ana.usuarioId,
        db_role: 'app_backend',
        entidade: 'profiles',
        acao: 'alterar',
        // O nome é dado pessoal: a auditoria diz que mudou, sem guardar o valor.
        campos: ['nome'],
        antes: { status: 'ativo' },
        depois: { status: 'ativo' },
        request_id: ana.requestId,
      },
    ]);
  });

  it('criar, alterar e apagar ficam registrados, com antes e depois', async () => {
    const caio = await criarPessoa(admin);
    const filtro = { userId: caio.usuarioId };
    const gravar = <T>(operacao: (repositorio: Repositorio) => Promise<T>) =>
      noAmbiente(ana, casa, operacao, banco);

    await gravar((r) => r.criar('workspaceMembers', filtro));
    await gravar((r) => r.alterar('workspaceMembers', { status: 'inativo' }, filtro));
    // Gravar o mesmo valor também é um registro, sem campos.
    await gravar((r) => r.alterar('workspaceMembers', { status: 'inativo' }, filtro));
    await gravar((r) => r.apagar('workspaceMembers', filtro));

    const linha = { workspace_id: casa, user_id: caio.usuarioId, role: 'membro' };
    const ativo = { ...linha, status: 'ativo' };
    const inativo = { ...linha, status: 'inativo' };
    const historico = await registros(`${casa}/${caio.usuarioId}`);
    expect(historico.map(({ acao, campos, antes, depois }) => [acao, campos, antes, depois])).toEqual([
      ['criar', null, null, ativo],
      ['alterar', ['status'], ativo, inativo],
      ['alterar', [], inativo, inativo],
      ['apagar', ['deleted_at', 'deleted_by'], inativo, inativo],
    ]);
    const [autores] = await admin`
      select created_by, updated_by, deleted_by, deleted_at > now() - interval '1 minute' as agora
      from public.workspace_members where workspace_id = ${casa} and user_id = ${caio.usuarioId}`;
    expect(autores).toEqual({
      created_by: ana.usuarioId,
      updated_by: ana.usuarioId,
      deleted_by: ana.usuarioId,
      agora: true,
    });
  });

  it('quem chama não escolhe autor, data, chave nem ambiente', async () => {
    const tentar = (valores: object) =>
      expect(
        noAmbiente(
          ana,
          casa,
          (r) => r.alterar('workspaceMembers', valores as never, { userId: bruno.usuarioId }),
          banco,
        ),
      ).rejects.toThrow(/preenchida pelo repositório|não muda depois de criada/);

    for (const coluna of ['createdBy', 'updatedBy', 'deletedBy', 'createdAt', 'updatedAt', 'deletedAt']) {
      await tentar({ [coluna]: null });
    }
    await tentar({ userId: ana.usuarioId });
    await tentar({ workspaceId: crypto.randomUUID() });
    await expect(
      noAmbiente(
        ana,
        casa,
        (r) =>
          r.criar('workspaceMembers', {
            userId: crypto.randomUUID(),
            createdBy: bruno.usuarioId,
          } as never),
        banco,
      ),
    ).rejects.toThrow('preenchida pelo repositório');
  });

  // Mesmo com um erro no nosso código, a permissão do banco não deixa.
  it('nem sem o repositório o backend apaga de verdade ou mexe nos históricos', async () => {
    const tentar = (operacao: Promise<unknown>) =>
      expect(operacao).rejects.toMatchObject(PERMISSAO_NEGADA);

    await tentar(banco.delete(workspaceMembers).execute());
    await tentar(banco.execute(trecho`truncate public.workspace_members cascade`));
    await tentar(banco.select().from(auditLogs).execute());
    await tentar(banco.update(auditLogs).set({ actorId: null }).execute());
    await tentar(banco.delete(auditLogs).execute());
    await tentar(banco.delete(securityEvents).execute());
    await tentar(banco.update(companyMembers).set({ role: 'administrador' }).execute());
  });

  it('operação desfeita não deixa mudança nem registro', async () => {
    const antes = (await registros(ana.usuarioId)).length;

    const falha = comoUsuario(
      ana,
      async (repositorio) => {
        expect(await repositorio.alterar('profiles', { nome: 'Pela Metade' }, {})).toBe(1);
        throw new Error('falha no meio');
      },
      { conexao: banco },
    );

    await expect(falha).rejects.toThrow('falha no meio');
    expect(await registros(ana.usuarioId)).toHaveLength(antes);
    const [{ nome }] = await admin`select nome from public.profiles where auth_user_id = ${ana.usuarioId}`;
    expect(nome).not.toBe('Pela Metade');
  });

  it('duas alterações ao mesmo tempo registram a sequência certa', async () => {
    const duas = criarBanco(inject('backendUrl'), { max: 2 });
    const filtro = { userId: bruno.usuarioId };
    try {
      let liberar = () => {};
      const espera = new Promise<void>((pronto) => (liberar = pronto));
      let alterou = () => {};
      const primeiraAlterou = new Promise<void>((pronto) => (alterou = pronto));
      const primeira = noAmbiente(
        ana,
        casa,
        async (r) => {
          await r.alterar('workspaceMembers', { status: 'inativo' }, filtro);
          alterou();
          await espera;
        },
        duas,
      );
      await primeiraAlterou;
      const segunda = noAmbiente(
        ana,
        casa,
        (r) => r.alterar('workspaceMembers', { status: 'ativo' }, filtro),
        duas,
      );
      await esperarTrava(admin, 'workspace_members');
      liberar();
      await Promise.all([primeira, segunda]);
    } finally {
      await duas.$client.end();
    }

    // Sem a trava, a segunda leria "ativo" e registraria que nada mudou.
    const ultimos = (await registros(`${casa}/${bruno.usuarioId}`)).slice(-2);
    expect(ultimos.map(({ antes, depois }) => [antes.status, depois.status]).sort()).toEqual([
      ['ativo', 'inativo'],
      ['inativo', 'ativo'],
    ]);
  });
});
