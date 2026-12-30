import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/env.js';
import { createRmSource } from '../src/rm/create-rm-source.js';
import type { SqlServerSettings } from '../src/rm/rm-connection.js';

// Configuração da fonte do RM. Todos os valores são fictícios.

const DATABASE = {
  RM_DB_HOST: 'servidor-ficticio',
  RM_DB_NAME: 'banco-ficticio',
  RM_DB_USER: 'usuario-ficticio',
  RM_DB_PASSWORD: 'senha-ficticia',
};

describe('variáveis do RM', () => {
  it('sem nada, ou vazias como no .env.example, ficam desligadas e com os padrões', () => {
    const blank = {
      RM_SOURCE: '', RM_DB_HOST: ' ', RM_DB_PORT: '', RM_DB_ENCRYPT: '', RM_DB_TRUST_SERVER_CERTIFICATE: '', RM_TIMEOUT_MS: '',
      RM_VERIFICATION_TTL_HOURS: '', RM_SALARY_VERIFICATION_TTL_MINUTES: '', IDENTITY_SECRET: '',
    };
    for (const input of [{}, blank]) {
      const env = envSchema.parse(input);
      expect(env).toMatchObject({
        RM_SOURCE: 'none',
        RM_DB_PORT: 1433,
        RM_DB_ENCRYPT: true,
        RM_DB_TRUST_SERVER_CERTIFICATE: false,
        RM_TIMEOUT_MS: 5000,
        RM_VERIFICATION_TTL_HOURS: 24,
        RM_SALARY_VERIFICATION_TTL_MINUTES: 30,
      });
      expect(env.RM_DB_HOST).toBeUndefined();
      expect(env.IDENTITY_SECRET).toBeUndefined();
    }
  });

  // A IDENTITY_SECRET é conferida ao montar a API (chat-identification.test.ts): o rm:check funciona sem ela
  it('none e simulated não exigem os dados do banco nem a chave da identificação', () => {
    for (const RM_SOURCE of ['none', 'simulated']) expect(envSchema.safeParse({ RM_SOURCE }).success).toBe(true);
  });

  it.each(Object.keys(DATABASE))('com sqlserver, %s ausente ou vazia é erro com o nome dela e sem valores', (missing) => {
    for (const value of [undefined, '']) {
      const result = envSchema.safeParse({ RM_SOURCE: 'sqlserver', ...DATABASE, [missing]: value });
      expect(result.success).toBe(false);
      expect(result.error!.issues.map(({ path }) => path)).toEqual([[missing]]);
      for (const secret of Object.values(DATABASE)) expect(JSON.stringify(result.error!.issues)).not.toContain(secret);
    }
  });

  it.each([
    ['RM_SOURCE', 'oracle'],
    ['RM_DB_PORT', '0'],
    ['RM_DB_ENCRYPT', 'sim'],
    ['RM_DB_TRUST_SERVER_CERTIFICATE', '1'],
    ['RM_TIMEOUT_MS', '-1'],
    ['RM_VERIFICATION_TTL_HOURS', '0'],
    ['RM_VERIFICATION_TTL_HOURS', '169'],
    ['RM_VERIFICATION_TTL_HOURS', 'um dia'],
    ['RM_SALARY_VERIFICATION_TTL_MINUTES', '0'],
    ['RM_SALARY_VERIFICATION_TTL_MINUTES', '1441'],
    ['RM_SALARY_VERIFICATION_TTL_MINUTES', 'meia hora'],
  ])('%s=%s é inválido', (name, value) => {
    expect(envSchema.safeParse({ [name]: value }).success).toBe(false);
  });
});

describe('escolha da fonte', () => {
  it('RM_SOURCE define a fonte', () => {
    expect(createRmSource(envSchema.parse({})).kind).toBe('none');
    expect(createRmSource(envSchema.parse({ RM_SOURCE: 'simulated' })).kind).toBe('simulated');
  });

  it('sqlserver só conecta no primeiro uso, com os dados configurados', async () => {
    const received: SqlServerSettings[] = [];
    const env = envSchema.parse({ RM_SOURCE: 'sqlserver', ...DATABASE, RM_DB_ENCRYPT: 'false', RM_TIMEOUT_MS: '900' });
    const source = createRmSource(env, async (settings) => {
      received.push(settings);
      throw new Error('sem rede nos testes');
    });
    expect(source.kind).toBe('sqlserver');
    expect(received).toEqual([]);
    await source.checkAccess();
    expect(received).toEqual([
      {
        host: 'servidor-ficticio',
        port: 1433,
        database: 'banco-ficticio',
        user: 'usuario-ficticio',
        password: 'senha-ficticia',
        encrypt: false,
        trustServerCertificate: false,
        timeoutMs: 900,
      },
    ]);
  });

  it('desligada, responde que não está configurada', async () => {
    const source = createRmSource(envSchema.parse({}));
    expect(await source.findVacationPeriods({ companyCode: 99, employeeNumber: '00101' })).toEqual({
      status: 'unavailable',
      reason: 'not-configured',
    });
    await source.close();
  });
});
