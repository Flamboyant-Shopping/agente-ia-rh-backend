import { afterEach, describe, expect, it } from 'vitest';
import { toVacationPeriods } from '../src/rm/vacation-rows.js';
import { sqlDate, vacationRow } from './helpers/rm-rows.js';

describe('tradução das linhas de férias', () => {
  const originalTimeZone = process.env.TZ;
  afterEach(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });

  it('traduz todas as colunas', () => {
    expect(toVacationPeriods([vacationRow()])).toEqual([
      {
        startDate: '2025-12-01',
        endDate: '2026-11-30',
        isComplete: true,
        referenceDate: '2026-11-30',
        calculationStatus: 'ok',
        accruedDays: 30,
        balanceDays: 20,
        daysToSchedule: 5,
        usedDays: 10,
        scheduledDays: 15,
        requestedDays: 0,
      },
    ]);
  });

  it('mantém a ordem, os dias quebrados, o saldo negativo e o zero de verdade', () => {
    const periods = toVacationPeriods([
      vacationRow({ PERIODO_COMPLETO: 0, DIAS_ACUMULADOS: 17.5, SALDO: -2.5, DIAS_A_MARCAR: 0 }),
      vacationRow({ SALDO: 0 }),
    ]);
    expect(periods).toMatchObject([
      { isComplete: false, accruedDays: 17.5, balanceDays: -2.5, daysToSchedule: 0 },
      { isComplete: true, balanceDays: 0 },
    ]);
  });

  it.each([
    ['COMPETENCIA_ATRASADA', 'stale-payroll-period'],
    ['PERIODO_FORA_DO_PADRAO', 'non-standard-period'],
    ['SITUACAO_NAO_TESTADA', 'unsupported-status'],
    ['FALTAS_A_CONFERIR', 'absences-to-review'],
    ['VALOR_NOVO', 'unsupported-status'],
    ['constructor', 'unsupported-status'],
  ])('%s vira %s, com os dias calculados em null, nunca zero', (rmValue, calculationStatus) => {
    const empty = { DIAS_ACUMULADOS: null, SALDO: null, DIAS_A_MARCAR: null };
    const expected = { calculationStatus, accruedDays: null, balanceDays: null, daysToSchedule: null, usedDays: 10 };
    expect(toVacationPeriods([vacationRow({ SITUACAO_CALCULO: rmValue, ...empty })])).toMatchObject([expected]);
    // Mesmo que o banco mande um número junto
    expect(toVacationPeriods([vacationRow({ SITUACAO_CALCULO: rmValue })])).toMatchObject([expected]);
  });

  it.each(['America/Sao_Paulo', 'UTC', 'Pacific/Auckland'])('a data não muda de dia no fuso %s', (timeZone) => {
    process.env.TZ = timeZone;
    const row = vacationRow({ INICIO_PERIODO: sqlDate('2026-01-01'), FIM_PERIODO: sqlDate('2026-12-31') });
    expect(toVacationPeriods([row])).toMatchObject([{ startDate: '2026-01-01', endDate: '2026-12-31' }]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['data em texto', { INICIO_PERIODO: '2025-12-01' }],
    ['data inválida', { INICIO_PERIODO: new Date(Number.NaN) }],
    ['data com hora', { FIM_PERIODO: new Date('2026-11-30T03:00:00.000Z') }],
    ['data ausente', { DATA_REFERENCIA: null }],
    ['dias em texto', { DIAS_USADOS: '10' }],
    ['dias usados ausentes', { DIAS_USADOS: null }],
    ['período completo fora de 0 e 1', { PERIODO_COMPLETO: 2 }],
    ['calculado sem saldo', { SALDO: null }],
    ['coluna que sumiu', { DIAS_ACUMULADOS: undefined }],
  ])('formato inesperado é recusado por inteiro: %s', (_name, changes) => {
    expect(toVacationPeriods([vacationRow(), vacationRow(changes)])).toBeUndefined();
  });
});
