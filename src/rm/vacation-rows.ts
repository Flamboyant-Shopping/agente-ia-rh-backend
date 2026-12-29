import { z } from 'zod';
import type { VacationCalculationStatus, VacationPeriod } from './rm-source.js';
import { sqlDay } from './sql-day.js';

// Único lugar que conhece as colunas da consulta de férias e os nomes delas em inglês.

const rowSchema = z.object({
  INICIO_PERIODO: sqlDay,
  FIM_PERIODO: sqlDay,
  PERIODO_COMPLETO: z.union([z.literal(0), z.literal(1)]),
  DATA_REFERENCIA: sqlDay,
  SITUACAO_CALCULO: z.string(),
  DIAS_ACUMULADOS: z.number().nullable(),
  SALDO: z.number().nullable(),
  DIAS_A_MARCAR: z.number().nullable(),
  DIAS_USADOS: z.number(),
  DIAS_MARCADOS: z.number(),
  DIAS_PEDIDOS: z.number(),
});

const STATUS_BY_RM_VALUE = new Map<string, VacationCalculationStatus>([
  ['OK', 'ok'],
  ['COMPETENCIA_ATRASADA', 'stale-payroll-period'],
  ['PERIODO_FORA_DO_PADRAO', 'non-standard-period'],
  ['SITUACAO_NAO_TESTADA', 'unsupported-status'],
  ['FALTAS_A_CONFERIR', 'absences-to-review'],
]);

const periodSchema = rowSchema
  .transform((row): VacationPeriod => {
    const calculationStatus = STATUS_BY_RM_VALUE.get(row.SITUACAO_CALCULO) ?? 'unsupported-status';
    const isCalculated = calculationStatus === 'ok';
    return {
      startDate: row.INICIO_PERIODO,
      endDate: row.FIM_PERIODO,
      isComplete: row.PERIODO_COMPLETO === 1,
      referenceDate: row.DATA_REFERENCIA,
      calculationStatus,
      accruedDays: isCalculated ? row.DIAS_ACUMULADOS : null,
      balanceDays: isCalculated ? row.SALDO : null,
      daysToSchedule: isCalculated ? row.DIAS_A_MARCAR : null,
      usedDays: row.DIAS_USADOS,
      scheduledDays: row.DIAS_MARCADOS,
      requestedDays: row.DIAS_PEDIDOS,
    };
  })
  // Calculado sem valor é contradição da consulta, e não um saldo zero
  .refine(
    (period) =>
      period.calculationStatus !== 'ok' ||
      (period.accruedDays !== null && period.balanceDays !== null && period.daysToSchedule !== null),
  );

/** Traduz as linhas da consulta; undefined se qualquer uma estiver fora do formato. O erro do zod não sai daqui: pode citar dados */
export function toVacationPeriods(rows: readonly unknown[]): VacationPeriod[] | undefined {
  const parsed = z.array(periodSchema).safeParse(rows);
  return parsed.success ? parsed.data : undefined;
}
