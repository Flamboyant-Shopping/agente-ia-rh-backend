import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { MonitoredRmSource, setRmSource } from '../src/rm/monitored-source.js';
import { RmConnectionError, type SqlServerSettings } from '../src/rm/rm-connection.js';
import type { RmSource } from '../src/rm/rm-source.js';
import { SimulatedRmSource } from '../src/rm/simulated-source.js';
import { SqlServerRmSource } from '../src/rm/sqlserver-source.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { accessRows, vacationRow } from './helpers/rm-rows.js';
import { observedRmSource } from './helpers/rm-source.js';

// Log das consultas ao RM e campo rm do /api/health

const KEY = { companyCode: 99, employeeNumber: '00101' };

/** Fonte com o log guardado em memória */
function monitored(source: RmSource) {
  const entries: { level: string; fields: object; message: string }[] = [];
  const log = (level: string) => (fields: object, message: string) => void entries.push({ level, fields, message });
  return { entries, source: new MonitoredRmSource(source, { info: log('info'), warn: log('warn') }) };
}

describe('log das consultas ao RM', () => {
  it('tem só o assunto, o resultado e a duração', async () => {
    const { entries, source } = monitored(new SimulatedRmSource());
    await source.findVacationPeriods(KEY);
    await source.findVacationPeriods({ ...KEY, employeeNumber: '00103' });
    await source.findVacationPeriods({ ...KEY, employeeNumber: '00208' });
    const durationMs = expect.any(Number);
    expect(entries).toEqual([
      { level: 'info', fields: { subject: 'vacation', outcome: 'ok', durationMs }, message: '[rm] query finished' },
      { level: 'info', fields: { subject: 'vacation', outcome: 'not-found', durationMs }, message: '[rm] query finished' },
      {
        level: 'warn',
        fields: { subject: 'vacation', outcome: 'unavailable', reason: 'connection-failed', durationMs },
        message: '[rm] query failed',
      },
    ]);
  });

  it.each([
    ['benefits', 'findBenefits'],
    ['payment', 'findPayment'],
    ['thirteenth-salary', 'findThirteenthSalary'],
  ] as const)('em %s, não diz o que foi perguntado nem traz valores', async (subject, method) => {
    const { entries, source } = monitored(new SimulatedRmSource());
    await source[method](KEY);
    await source[method]({ ...KEY, employeeNumber: '00208' });
    const durationMs = expect.any(Number);
    expect(entries).toEqual([
      { level: 'info', fields: { subject, outcome: 'ok', durationMs }, message: '[rm] query finished' },
      {
        level: 'warn',
        fields: { subject, outcome: 'unavailable', reason: 'connection-failed', durationMs },
        message: '[rm] query failed',
      },
    ]);
  });

  it('na identificação, não traz celular, nascimento, CPF, nome, chapa nem a quantidade de vínculos', async () => {
    const { entries, source } = monitored(new SimulatedRmSource());
    const phone = { areaCode: '62', lastDigits: '00000001' };
    expect((await source.findRegistration(phone)).status).toBe('ok');
    expect((await source.findEmploymentLinks({ ...phone, birthDate: '1992-02-14', cpfPrefix: '381' })).status).toBe('ok');
    await source.findEmploymentLinks({ ...phone, birthDate: '1992-02-14', cpfPrefix: '999' });
    const durationMs = expect.any(Number);
    const message = '[rm] query finished';
    // O objeto inteiro: nenhum outro campo
    expect(entries).toEqual([
      { level: 'info', fields: { subject: 'registration', outcome: 'ok', durationMs }, message },
      { level: 'info', fields: { subject: 'identity', outcome: 'ok', durationMs }, message },
      { level: 'info', fields: { subject: 'identity', outcome: 'not-found', durationMs }, message },
    ]);
  });

  it('nunca traz chapa, datas, servidor, usuário, senha, banco ou SQL, nem nas falhas', async () => {
    const secrets = ['00101', '2025', '2026', 'servidor-ficticio', 'usuario-ficticio', 'senha-ficticia', 'BANCO_FICTICIO', 'SELECT', 'dbo'];
    const detailed = new Error('SELECT em servidor-ficticio com usuario-ficticio, senha-ficticia e 00101');
    const settings = { host: 'servidor-ficticio', user: 'usuario-ficticio', password: 'senha-ficticia' } as SqlServerSettings;
    const answers: { access: unknown[]; vacation: unknown[] | Error }[] = [
      { access: accessRows(), vacation: [vacationRow()] },
      { access: accessRows(), vacation: [vacationRow({ SALDO: '00101' })] },
      { access: accessRows(), vacation: detailed },
      { access: accessRows(), vacation: new RmConnectionError('timeout') },
      { access: accessRows(0), vacation: [] },
      { access: [], vacation: [] },
    ];
    const reasons: unknown[] = [];
    for (const { access, vacation } of answers) {
      const { entries, source } = monitored(
        new SqlServerRmSource(settings, async () => ({
          run: async (name) => {
            const rows = name === 'accessCheck' ? access : vacation;
            if (rows instanceof Error) throw rows;
            return rows;
          },
          close: async () => {},
        })),
      );
      await source.findVacationPeriods(KEY);
      expect(entries).toHaveLength(1);
      const fields = entries[0]!.fields as { reason?: string; durationMs: number };
      reasons.push(fields.reason);
      // A duração é um número qualquer: fica fora da procura
      const text = JSON.stringify([entries[0]!.message, { ...fields, durationMs: 0 }]);
      for (const secret of secrets) expect(text).not.toContain(secret);
    }
    // A conferência que falha e o usuário que pode gravar deixam o motivo no log
    expect(reasons).toEqual([undefined, 'unexpected-format', 'connection-failed', 'timeout', 'can-write', 'access-check-failed']);
  });

  it('erro lançado por defeito de uma fonte vira indisponível', async () => {
    const broken = new SimulatedRmSource();
    broken.findVacationPeriods = async () => {
      throw new Error('00101');
    };
    const { entries, source } = monitored(broken);
    expect(await source.findVacationPeriods(KEY)).toEqual({ status: 'unavailable', reason: 'query-failed' });
    expect(JSON.stringify(entries)).not.toContain('00101');
  });
});

describe('RM no /api/health', () => {
  afterEach(() => setRmSource(undefined));

  it('mostra a fonte e se a última consulta deu certo, sem consultar o RM, e o app fecha a fonte', async () => {
    let queries = 0;
    let closed = 0;
    const simulated = new SimulatedRmSource();
    const count = () => {
      queries += 1;
    };
    const rmSource: RmSource = {
      ...observedRmSource('simulated', count, simulated),
      findRegistration: (phone) => {
        count();
        return simulated.findRegistration(phone);
      },
      findEmploymentLinks: (identity) => {
        count();
        return simulated.findEmploymentLinks(identity);
      },
      checkAccess: () => {
        queries += 1;
        return simulated.checkAccess();
      },
      close: async () => {
        closed += 1;
      },
    };
    const app = await buildApp({ logger: false, armazenamento: new MemoryStateStorage(), rmSource });
    const health = async () => (await app.inject({ method: 'GET', url: '/api/health' })).json().rm;
    expect(await health()).toEqual({ source: 'simulated', lastQueryOk: null });
    expect(queries).toBe(0);

    // A mesma ligação do app, com a consulta feita por fora, sem passar pelo chat
    const { source } = monitored(rmSource);
    setRmSource(source);
    await source.findVacationPeriods({ ...KEY, employeeNumber: '00208' });
    expect(await health()).toEqual({ source: 'simulated', lastQueryOk: false });
    // Nenhum período encontrado também é consulta que deu certo
    await source.findVacationPeriods({ ...KEY, employeeNumber: '00103' });
    expect(await health()).toEqual({ source: 'simulated', lastQueryOk: true });
    expect(queries).toBe(2);

    await app.close();
    expect(closed).toBe(1);
  });
});
