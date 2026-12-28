import { describe, expect, it } from 'vitest';
import { lerConfiguracao } from '../src/config.ts';

const valida = {
  DATABASE_URL: 'postgresql://app_backend:ficticia@127.0.0.1:54322/postgres',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'chave-ficticia',
};

describe('configuração do backend', () => {
  it('aceita o usuário restrito, com ou sem o projeto do pooler', () => {
    expect(lerConfiguracao(valida)).toEqual(valida);
    const DATABASE_URL = valida.DATABASE_URL.replace('app_backend', 'app_backend.projeto');
    expect(lerConfiguracao({ ...valida, DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
  });

  it.each(['postgres', 'service_role', 'app_backend_admin'])('recusa conectar como %s', (papel) => {
    const DATABASE_URL = valida.DATABASE_URL.replace('app_backend', papel);
    expect(() => lerConfiguracao({ ...valida, DATABASE_URL })).toThrow('DATABASE_URL');
  });

  it('diz o que falta sem mostrar nenhum valor', () => {
    const DATABASE_URL = valida.DATABASE_URL.replace('app_backend', 'postgres');
    const ler = () => lerConfiguracao({ ...valida, DATABASE_URL, SUPABASE_URL: '' });
    expect(ler).toThrow('inválida: DATABASE_URL, SUPABASE_URL.');
    expect(ler).not.toThrow('ficticia');
  });
});
