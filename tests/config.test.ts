import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.ts';

const valid = {
  DATABASE_URL: 'postgresql://app_backend:ficticia@127.0.0.1:54322/postgres',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'chave-ficticia',
  SUPABASE_SECRET_KEY: 'segredo-ficticio',
  MAILPIT_URL: 'http://127.0.0.1:54324',
  APP_URL: 'http://localhost:8081',
};

describe('configuração do backend', () => {
  it('aceita o usuário restrito, com ou sem o projeto do pooler', () => {
    expect(readConfig(valid)).toEqual(valid);
    const DATABASE_URL = valid.DATABASE_URL.replace('app_backend', 'app_backend.projeto');
    expect(readConfig({ ...valid, DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
  });

  it.each(['postgres', 'service_role', 'app_backend_admin'])('recusa conectar como %s', (role) => {
    const DATABASE_URL = valid.DATABASE_URL.replace('app_backend', role);
    expect(() => readConfig({ ...valid, DATABASE_URL })).toThrow('DATABASE_URL');
  });

  it('só envia convite para a caixa de teste desta máquina', () => {
    expect(() => readConfig({ ...valid, MAILPIT_URL: 'http://exemplo.test' })).toThrow('MAILPIT_URL');
  });

  it('diz o que falta sem mostrar nenhum valor', () => {
    const DATABASE_URL = valid.DATABASE_URL.replace('app_backend', 'postgres');
    const read = () => readConfig({ ...valid, DATABASE_URL, SUPABASE_URL: '' });
    expect(read).toThrow('inválida: DATABASE_URL, SUPABASE_URL.');
    expect(read).not.toThrow('ficticia');
  });
});
