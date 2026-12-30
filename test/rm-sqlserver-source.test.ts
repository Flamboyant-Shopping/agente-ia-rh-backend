import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_CHECK_ROWS, type RmQueryName } from '../src/rm/query-catalog.js';
import { RmConnectionError, type RmConnection, type SqlServerSettings } from '../src/rm/rm-connection.js';
import { RETRY_DELAY_MS, SqlServerRmSource } from '../src/rm/sqlserver-source.js';
import {
  accessRows,
  benefitRow,
  employmentLinkRow,
  firstInstallmentRow,
  paymentRow,
  registrationRow,
  vacationRow,
} from './helpers/rm-rows.js';

// Fonte do SQL Server com uma conexão falsa: sem rede e sem banco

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
const KEY = { companyCode: 99, employeeNumber: '00101' };

type Rows = unknown[] | Error;

/** Banco falso: o que ele responde pode mudar durante o teste */
function fakeRm() {
  const state = {
    connectError: undefined as Error | undefined,
    access: accessRows() as Rows,
    vacation: [vacationRow()] as Rows,
    benefits: [benefitRow()] as Rows,
    payment: [paymentRow()] as Rows,
    thirteenthSalary: [firstInstallmentRow()] as Rows,
    registration: [registrationRow()] as Rows,
    employmentLinks: [employmentLinkRow()] as Rows,
    opened: 0,
    closed: 0,
    queries: [] as { name: string; values: unknown }[],
  };
  const connect = async (): Promise<RmConnection> => {
    state.opened += 1;
    if (state.connectError) throw state.connectError;
    return {
      run: async (name, values) => {
        state.queries.push({ name, values });
        const answers: Record<RmQueryName, Rows> = {
          accessCheck: state.access,
          vacationPeriods: state.vacation,
          benefits: state.benefits,
          payment: state.payment,
          thirteenthSalary: state.thirteenthSalary,
          registration: state.registration,
          employmentLinks: state.employmentLinks,
        };
        const rows: Rows = answers[name];
        if (rows instanceof Error) throw rows;
        return rows;
      },
      close: async () => {
        state.closed += 1;
      },
    };
  };
  const names = () => state.queries.map(({ name }) => name);
  return { state, names, source: new SqlServerRmSource(SETTINGS, connect) };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe('consulta de férias', () => {
  it('abre só no primeiro uso, confere o acesso antes e reaproveita o pool', async () => {
    const { state, names, source } = fakeRm();
    expect(state.opened).toBe(0);
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'ok', data: [{ balanceDays: 20 }] });
    await source.findVacationPeriods(KEY);
    expect(state.opened).toBe(1);
    expect(names()).toEqual(['accessCheck', 'vacationPeriods', 'vacationPeriods']);
    expect(state.queries[0]!.values).toEqual({
      permission1: 'INSERT',
      permission2: 'UPDATE',
      permission3: 'DELETE',
      permission4: 'ALTER',
      permission5: 'CONTROL',
    });
    expect(state.queries[1]!.values).toEqual(KEY);
  });

  it('sem nenhuma linha é não encontrado', async () => {
    const { state, source } = fakeRm();
    state.vacation = [];
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'not-found' });
  });

  it.each([
    ['chapa vazia', { companyCode: 99, employeeNumber: ' ' }],
    ['chapa que não cabe no parâmetro', { companyCode: 99, employeeNumber: '0'.repeat(17) }],
    ['coligada quebrada', { companyCode: 1.5, employeeNumber: '00101' }],
  ])('%s é não encontrado, sem consultar', async (_name, key) => {
    const { state, source } = fakeRm();
    expect(await source.findVacationPeriods(key)).toEqual({ status: 'not-found' });
    expect(state.opened).toBe(0);
  });

  it('linha fora do formato é indisponível', async () => {
    const { state, source } = fakeRm();
    state.vacation = [vacationRow({ SALDO: '20' })];
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'unexpected-format' });
  });

  it.each(['timeout', 'query-failed'] as const)('%s é indisponível e não descarta o pool', async (reason) => {
    const { state, source } = fakeRm();
    state.vacation = new RmConnectionError(reason);
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason });
    state.vacation = [vacationRow()];
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'ok' });
    expect(state.opened).toBe(1);
  });
});

describe('consulta de benefícios', () => {
  it('confere o acesso antes e passa só a coligada e a chapa', async () => {
    vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
    const { state, names, source } = fakeRm();
    expect(await source.findBenefits(KEY)).toMatchObject({
      status: 'ok',
      data: { payrollStatus: 'recent', payrollMonth: 11, foodAllowance: 855.4 },
    });
    expect(names()).toEqual(['accessCheck', 'benefits']);
    expect(state.queries[1]!.values).toEqual(KEY);
  });

  it('a idade da folha usa o mês de Brasília', async () => {
    const { source } = fakeRm();
    // Ainda é 31 de janeiro em Brasília
    vi.setSystemTime(new Date('2027-02-01T02:00:00.000Z'));
    expect(await source.findBenefits(KEY)).toMatchObject({ data: { payrollStatus: 'recent' } });
    vi.setSystemTime(new Date('2027-02-01T03:00:00.000Z'));
    expect(await source.findBenefits(KEY)).toMatchObject({ data: { payrollStatus: 'stale' } });
  });

  it('sem linhas, fora do formato, com falha, com chapa inválida e com usuário que pode gravar', async () => {
    const { state, source } = fakeRm();
    state.benefits = [];
    expect(await source.findBenefits(KEY)).toEqual({ status: 'not-found' });
    state.benefits = [benefitRow({ VALOR: '1' })];
    expect(await source.findBenefits(KEY)).toEqual({ status: 'unavailable', reason: 'unexpected-format' });
    state.benefits = new RmConnectionError('timeout');
    expect(await source.findBenefits(KEY)).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(await source.findBenefits({ ...KEY, employeeNumber: ' ' })).toEqual({ status: 'not-found' });

    const writable = fakeRm();
    writable.state.access = accessRows(0);
    expect(await writable.source.findBenefits(KEY)).toEqual({ status: 'unavailable', reason: 'can-write' });
    expect(writable.names()).toEqual(['accessCheck']);
  });
});

describe('consulta de pagamento e cadastro', () => {
  it('confere o acesso antes, passa só a coligada e a chapa e usa o mês de Brasília', async () => {
    // Ainda é 31 de janeiro em Brasília
    vi.setSystemTime(new Date('2027-02-01T02:00:00.000Z'));
    const { state, names, source } = fakeRm();
    expect(await source.findPayment(KEY)).toMatchObject({
      status: 'ok',
      data: { salary: { amount: 2134.5 }, payroll: { payrollStatus: 'recent' } },
    });
    expect(names()).toEqual(['accessCheck', 'payment']);
    expect(state.queries[1]!.values).toEqual(KEY);
    vi.setSystemTime(new Date('2027-02-01T03:00:00.000Z'));
    expect(await source.findPayment(KEY)).toMatchObject({ data: { payroll: { payrollStatus: 'stale' } } });
  });

  it('sem linhas, fora do formato, com falha, com chapa inválida e com usuário que pode gravar', async () => {
    const { state, source } = fakeRm();
    state.payment = [];
    expect(await source.findPayment(KEY)).toEqual({ status: 'not-found' });
    state.payment = [paymentRow(), paymentRow()];
    expect(await source.findPayment(KEY)).toEqual({ status: 'unavailable', reason: 'unexpected-format' });
    state.payment = new RmConnectionError('timeout');
    expect(await source.findPayment(KEY)).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(await source.findPayment({ ...KEY, employeeNumber: ' ' })).toEqual({ status: 'not-found' });

    const writable = fakeRm();
    writable.state.access = accessRows(0);
    expect(await writable.source.findPayment(KEY)).toEqual({ status: 'unavailable', reason: 'can-write' });
    expect(writable.names()).toEqual(['accessCheck']);
  });
});

describe('consulta do 13º', () => {
  it('confere o acesso antes e passa só a coligada e a chapa', async () => {
    const { state, names, source } = fakeRm();
    expect(await source.findThirteenthSalary(KEY)).toMatchObject({
      status: 'ok',
      data: { year: 2026, installments: { first: { net: { amount: 1444 } }, second: null } },
    });
    expect(names()).toEqual(['accessCheck', 'thirteenthSalary']);
    expect(state.queries[1]!.values).toEqual(KEY);
  });

  it('sem linhas, fora do formato, com falha, com chapa inválida e com usuário que pode gravar', async () => {
    const { state, source } = fakeRm();
    state.thirteenthSalary = [];
    expect(await source.findThirteenthSalary(KEY)).toEqual({ status: 'not-found' });
    state.thirteenthSalary = [firstInstallmentRow({ LIQUIDO: '1' })];
    expect(await source.findThirteenthSalary(KEY)).toEqual({ status: 'unavailable', reason: 'unexpected-format' });
    state.thirteenthSalary = new RmConnectionError('timeout');
    expect(await source.findThirteenthSalary(KEY)).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(await source.findThirteenthSalary({ ...KEY, employeeNumber: ' ' })).toEqual({ status: 'not-found' });

    const writable = fakeRm();
    writable.state.access = accessRows(0);
    expect(await writable.source.findThirteenthSalary(KEY)).toEqual({ status: 'unavailable', reason: 'can-write' });
    expect(writable.names()).toEqual(['accessCheck']);
  });
});

describe('consultas da identificação', () => {
  const PHONE = { areaCode: '62', lastDigits: '00000001' };
  const IDENTITY = { ...PHONE, birthDate: '1990-03-12', cpfPrefix: '012' };

  it('conferem o acesso antes e passam só o que cada uma usa', async () => {
    const { state, names, source } = fakeRm();
    expect(await source.findRegistration(PHONE)).toEqual({ status: 'ok', data: 1 });
    expect(await source.findEmploymentLinks(IDENTITY)).toMatchObject({
      status: 'ok',
      data: [{ companyCode: 99, employeeNumber: '00101', personCode: '9001', contractType: 'CLT', level: 'analista' }],
    });
    expect(names()).toEqual(['accessCheck', 'registration', 'employmentLinks']);
    expect(state.queries[1]!.values).toEqual(PHONE);
    expect(state.queries[2]!.values).toEqual(IDENTITY);
  });

  it('nenhum vínculo é não encontrado, nas duas', async () => {
    const { state, source } = fakeRm();
    state.registration = [registrationRow(0)];
    state.employmentLinks = [];
    expect(await source.findRegistration(PHONE)).toEqual({ status: 'not-found' });
    expect(await source.findEmploymentLinks(IDENTITY)).toEqual({ status: 'not-found' });
  });

  it('fora do formato, com falha e com usuário que pode gravar', async () => {
    const { state, source } = fakeRm();
    state.registration = [registrationRow('1')];
    state.employmentLinks = [employmentLinkRow({ CHAPA: null })];
    const unexpected = { status: 'unavailable', reason: 'unexpected-format' };
    expect(await source.findRegistration(PHONE)).toEqual(unexpected);
    expect(await source.findEmploymentLinks(IDENTITY)).toEqual(unexpected);
    state.registration = new RmConnectionError('timeout');
    state.employmentLinks = new RmConnectionError('timeout');
    expect(await source.findRegistration(PHONE)).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(await source.findEmploymentLinks(IDENTITY)).toEqual({ status: 'unavailable', reason: 'timeout' });

    const writable = fakeRm();
    writable.state.access = accessRows(0);
    expect(await writable.source.findRegistration(PHONE)).toEqual({ status: 'unavailable', reason: 'can-write' });
    expect(await writable.source.findEmploymentLinks(IDENTITY)).toEqual({ status: 'unavailable', reason: 'can-write' });
    expect(writable.names()).toEqual(['accessCheck']);
  });
});

describe('falha de conexão', () => {
  it('espera 30 segundos antes de tentar de novo', async () => {
    const { state, source } = fakeRm();
    state.connectError = new RmConnectionError('connection-failed');
    const failure = { status: 'unavailable', reason: 'connection-failed' };
    expect(RETRY_DELAY_MS).toBe(30_000);
    expect(await source.findVacationPeriods(KEY)).toEqual(failure);
    state.connectError = undefined;
    advance(RETRY_DELAY_MS - 1);
    expect(await source.findVacationPeriods(KEY)).toEqual(failure);
    expect(state.opened).toBe(1);
    advance(1);
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'ok' });
    expect(state.opened).toBe(2);
  });

  it('tempo esgotado ao conectar também espera; erro desconhecido não é lançado', async () => {
    for (const error of [new RmConnectionError('timeout'), new Error('falha em servidor-ficticio')]) {
      const { state, source } = fakeRm();
      state.connectError = error;
      expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'connection-failed' });
      await source.findVacationPeriods(KEY);
      expect(state.opened).toBe(1);
    }
  });

  it('conexão perdida descarta o pool uma vez, espera e confere o acesso de novo no pool novo', async () => {
    const { state, names, source } = fakeRm();
    await source.findVacationPeriods(KEY);
    state.vacation = new RmConnectionError('connection-failed');
    await Promise.all([source.findVacationPeriods(KEY), source.findVacationPeriods(KEY)]);
    expect(state).toMatchObject({ opened: 1, closed: 1 });

    state.vacation = [vacationRow()];
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'unavailable' });
    advance(RETRY_DELAY_MS);
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'ok' });
    expect(state.opened).toBe(2);
    expect(names().filter((name) => name === 'accessCheck')).toHaveLength(2);
  });
});

describe('consultas simultâneas', () => {
  it('esperam a mesma conexão e a mesma conferência, no começo e depois da espera', async () => {
    const { state, names, source } = fakeRm();
    const three = () => Promise.all([1, 2, 3].map(() => source.findVacationPeriods(KEY)));
    state.connectError = new RmConnectionError('connection-failed');
    expect((await three()).map(({ status }) => status)).toEqual(['unavailable', 'unavailable', 'unavailable']);
    expect(state.opened).toBe(1);

    state.connectError = undefined;
    advance(RETRY_DELAY_MS);
    expect((await three()).map(({ status }) => status)).toEqual(['ok', 'ok', 'ok']);
    expect(state.opened).toBe(2);
    expect(names()).toEqual(['accessCheck', 'vacationPeriods', 'vacationPeriods', 'vacationPeriods']);
  });
});

describe('conferência de acesso', () => {
  it('só leitura: mostra o banco', async () => {
    const { source } = fakeRm();
    expect(await source.checkAccess()).toEqual({ status: 'read-only', databaseName: 'BANCO_FICTICIO' });
  });

  it.each(Array.from({ length: ACCESS_CHECK_ROWS }, (_, index) => index))(
    'com a resposta %i positiva, o usuário pode gravar e nada é consultado',
    async (index) => {
      const { state, names, source } = fakeRm();
      state.access = accessRows(index);
      expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'can-write' });
      expect(await source.checkAccess()).toEqual({ status: 'can-write', databaseName: 'BANCO_FICTICIO' });
      expect(names()).toEqual(['accessCheck']);
      expect(state.closed).toBe(1);
    },
  );

  it.each<[string, Rows]>([
    ['erro', new RmConnectionError('query-failed')],
    ['tempo esgotado', new RmConnectionError('timeout')],
    ['nenhuma linha', []],
    ['linha a menos', accessRows().slice(1)],
    ['resposta nula', accessRows(5, null)],
    ['formato inesperado', accessRows(5, '0')],
  ])('conferência que falha não libera a consulta: %s', async (_name, access) => {
    const { state, names, source } = fakeRm();
    state.access = access;
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'access-check-failed' });
    expect(names()).toEqual(['accessCheck']);
    expect(state.closed).toBe(1);
  });

  it('corrigida a permissão, volta sozinha depois de 30 segundos', async () => {
    const { state, source } = fakeRm();
    state.access = accessRows(0);
    await source.findVacationPeriods(KEY);
    state.access = accessRows();
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'can-write' });
    advance(RETRY_DELAY_MS);
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'ok' });
  });
});

describe('encerramento', () => {
  it('fecha o pool aberto, inclusive o que ainda estava abrindo, e não abre outro', async () => {
    const { state, source } = fakeRm();
    const pending = source.findVacationPeriods(KEY);
    await source.close();
    await pending;
    expect(state).toMatchObject({ opened: 1, closed: 1 });
    expect(await source.findVacationPeriods(KEY)).toMatchObject({ status: 'unavailable' });
    expect(state.opened).toBe(1);
  });

  it('sem uso, não abre nada para fechar', async () => {
    const { state, source } = fakeRm();
    await source.close();
    expect(state).toMatchObject({ opened: 0, closed: 0 });
  });
});
