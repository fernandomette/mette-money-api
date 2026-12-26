import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  apagarUsuarioFicticio,
  clienteDoApp,
  criarUsuarioFicticio,
  entrarComo,
  type UsuarioFicticio,
} from './apoio/usuarios';

// Cobre só o que já existe: login e porta de entrada da API. O isolamento entre ambientes
// (T01) entra aqui quando as tabelas de ambientes existirem (cards #2 a #5).
describe('autenticação na API local', () => {
  const usuarios: UsuarioFicticio[] = [];
  let ana: UsuarioFicticio;
  let bruno: UsuarioFicticio;

  beforeAll(async () => {
    ana = await criarUsuarioFicticio();
    usuarios.push(ana);
    bruno = await criarUsuarioFicticio();
    usuarios.push(bruno);
  });

  afterAll(async () => {
    for (const usuario of usuarios) await apagarUsuarioFicticio(usuario);
  });

  it('cada sessão é reconhecida pelo servidor como o próprio usuário', async () => {
    const sessaoAna = await entrarComo(ana);
    const sessaoBruno = await entrarComo(bruno);

    // getUser pergunta ao servidor quem é o dono do token; não lê da memória do cliente.
    expect((await sessaoAna.auth.getUser()).data.user?.id).toBe(ana.id);
    expect((await sessaoBruno.auth.getUser()).data.user?.id).toBe(bruno.id);
  });

  it('recusa senha errada', async () => {
    const { data, error } = await clienteDoApp().auth.signInWithPassword({
      email: ana.email,
      password: 'senha-errada',
    });

    expect(error?.code).toBe('invalid_credentials');
    expect(data.session).toBeNull();
  });

  it('recusa token adulterado', async () => {
    const sessao = await entrarComo(ana);
    const token = (await sessao.auth.getSession()).data.session?.access_token ?? '';
    const [cabecalho, , assinatura] = token.split('.');
    // Mesma assinatura, mas com o conteúdo trocado para se passar por Bruno.
    const conteudo = Buffer.from(
      JSON.stringify({ sub: bruno.id, role: 'authenticated', exp: 4_102_444_800 }),
    ).toString('base64url');

    const resposta = await chamarRest(`${cabecalho}.${conteudo}.${assinatura}`);

    expect(resposta.status).toBe(401);
  });

  it('aceita o token verdadeiro na API REST', async () => {
    const sessao = await entrarComo(ana);
    const token = (await sessao.auth.getSession()).data.session?.access_token ?? '';

    const resposta = await chamarRest(token);

    // A tabela não existe: chegar ao 404 prova que o token passou pela verificação.
    expect(resposta.status).toBe(404);
  });

  it('usuário comum não acessa as funções administrativas de login', async () => {
    const sessao = await entrarComo(ana);

    const { data, error } = await sessao.auth.admin.listUsers();

    expect([401, 403]).toContain(error?.status);
    expect(data.users).toEqual([]);
  });
});

function chamarRest(token: string) {
  return fetch(`${inject('apiUrl')}/rest/v1/tabela_que_nao_existe`, {
    headers: { apikey: inject('chavePublica'), Authorization: `Bearer ${token}` },
  });
}
