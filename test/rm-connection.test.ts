import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RM_QUERIES } from '../src/rm/query-catalog.js';
import { connectSqlServer, failureReason, RmConnectionError, type SqlServerSettings } from '../src/rm/rm-connection.js';

// Uso da biblioteca mssql, trocada por uma falsa: sem rede e sem banco

const fake = vi.hoisted(() => ({
  configs: [] as Record<string, unknown>[],
  events: [] as string[],
  inputs: [] as unknown[][],
  texts: [] as string[],
  connect: async () => {},
  query: async () => ({ recordset: [] as unknown[] }),
  closed: 0,
}));

vi.mock('mssql', () => ({
  default: {
    Int: 'Int',
    Date: 'Date',
    VarChar: (length: number) => `VarChar(${length})`,
    ConnectionPool: class {
      constructor(config: Record<string, unknown>) {
        fake.configs.push(config);
      }
      on(event: string) {
        fake.events.push(event);
      }
      connect() {
        return fake.connect();
      }
      request() {
        return {
          input: (...args: unknown[]) => fake.inputs.push(args),
          query: (text: string) => {
            fake.texts.push(text);
            return fake.query();
          },
        };
      }
      async close() {
        fake.closed += 1;
      }
    },
  },
}));

const SETTINGS: SqlServerSettings = {
  host: 'servidor-ficticio',
  port: 1433,
  database: 'banco-ficticio',
  user: 'usuario-ficticio',
  password: 'senha-ficticia',
  encrypt: true,
  trustServerCertificate: false,
  timeoutMs: 5000,
};

/** Erro no formato do mssql */
const mssqlError = (name: string, code: string, extra: object = {}) =>
  Object.assign(new Error('falha em servidor-ficticio com usuario-ficticio'), { name, code, ...extra });

beforeEach(() => {
  Object.assign(fake, { configs: [], events: [], inputs: [], texts: [], closed: 0 });
  fake.connect = async () => {};
  fake.query = async () => ({ recordset: [] });
});

describe('conexão com o SQL Server', () => {
  it('abre um pool de no máximo 4, com o tempo limite na conexão e na consulta e as datas em UTC', async () => {
    const connection = await connectSqlServer(SETTINGS);
    expect(fake.configs).toHaveLength(1);
    expect(fake.configs[0]).toMatchObject({
      server: 'servidor-ficticio',
      port: 1433,
      connectionTimeout: 5000,
      requestTimeout: 5000,
      pool: { max: 4, min: 0 },
      options: { encrypt: true, trustServerCertificate: false, useUTC: true },
    });
    // Sem isto, um erro solto do pool derrubaria a API
    expect(fake.events).toContain('error');
    await connection.close();
    expect(fake.closed).toBe(1);
  });

  it('manda o texto do catálogo e os valores como parâmetros com tipo, com os zeros à esquerda', async () => {
    fake.query = async () => ({ recordset: [{ A: 1 }] });
    const connection = await connectSqlServer(SETTINGS);
    expect(await connection.run('vacationPeriods', { companyCode: 99, employeeNumber: '00101' })).toEqual([{ A: 1 }]);
    expect(fake.texts).toEqual([RM_QUERIES.vacationPeriods.text]);
    expect(fake.inputs).toEqual([
      ['companyCode', 'Int', 99],
      ['employeeNumber', 'VarChar(16)', '00101'],
    ]);
  });

  it('a data vai com o tipo Date, à meia-noite em UTC: o mesmo dia em qualquer fuso', async () => {
    const connection = await connectSqlServer(SETTINGS);
    await connection.run('employmentLinks', {
      areaCode: '62',
      lastDigits: '00000001',
      birthDate: '1990-03-12',
      cpfPrefix: '012',
    });
    expect(fake.texts).toEqual([RM_QUERIES.employmentLinks.text]);
    expect(fake.inputs).toHaveLength(4);
    expect(fake.inputs).toContainEqual(['areaCode', 'VarChar(16)', '62']);
    expect(fake.inputs).toContainEqual(['lastDigits', 'VarChar(16)', '00000001']);
    expect(fake.inputs).toContainEqual(['birthDate', 'Date', new Date('1990-03-12T00:00:00.000Z')]);
    expect(fake.inputs).toContainEqual(['cpfPrefix', 'VarChar(16)', '012']);
  });

  it('a falha sai só com o motivo, sem a mensagem do driver', async () => {
    fake.connect = async () => {
      throw mssqlError('ConnectionError', 'ELOGIN');
    };
    const error: unknown = await connectSqlServer(SETTINGS).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RmConnectionError);
    expect(error).toMatchObject({ reason: 'login-failed', message: 'login-failed' });

    fake.connect = async () => {};
    fake.query = async () => {
      throw mssqlError('RequestError', 'ETIMEOUT');
    };
    const connection = await connectSqlServer(SETTINGS);
    await expect(connection.run('vacationPeriods', { companyCode: 99, employeeNumber: '00101' })).rejects.toMatchObject({
      reason: 'timeout',
      message: 'timeout',
    });
  });

  class TimeoutError extends Error {}

  it.each([
    ['acesso recusado', mssqlError('ConnectionError', 'ELOGIN'), 'login-failed'],
    ['tempo esgotado ao conectar', mssqlError('ConnectionError', 'ETIMEOUT'), 'connection-failed'],
    ['rede', mssqlError('ConnectionError', 'ESOCKET'), 'connection-failed'],
    ['tempo esgotado na consulta', mssqlError('RequestError', 'ETIMEOUT'), 'timeout'],
    ['erro do SQL Server', mssqlError('RequestError', 'EREQUEST', { number: 229 }), 'query-failed'],
    ['parâmetro recusado', mssqlError('RequestError', 'EPARAM'), 'query-failed'],
    ['conexão perdida na consulta', mssqlError('RequestError', 'EREQUEST'), 'connection-failed'],
    ['conexão fechada na consulta', mssqlError('RequestError', 'ECLOSE'), 'connection-failed'],
    ['todas as conexões ocupadas', new TimeoutError(), 'timeout'],
    ['valor que não é erro', 'falha', 'connection-failed'],
  ])('motivo da falha: %s', (_name, error, reason) => {
    expect(failureReason(error)).toBe(reason);
  });
});
