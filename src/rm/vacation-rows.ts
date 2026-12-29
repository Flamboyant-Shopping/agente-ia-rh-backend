import { z } from 'zod';
import type { VacationCalculationStatus, VacationPeriod } from './rm-source.js';

// Único lugar que conhece as colunas da consulta de férias e os nomes delas em inglês.

const DAY_MS = 24 * 60 * 60_000;

// O driver devolve DATE como meia-noite em UTC (useUTC, em rm-connection.ts): o dia sai em UTC, nunca no fuso do servidor.
// Outra hora quer dizer que o driver mudou, e o dia poderia sair errado: melhor recusar
const day = z
  .date()
  .refine((value) => value.getTime() % DAY_MS === 0)
  .transform((value) => value.toISOString().slice(0, 10));

const rowSchema = z.object({
  INICIO_PERIODO: day,
  FIM_PERIODO: day,
  PERIODO_COMPLETO: z.union([z.literal(0), z.literal(1)]),
  DATA_REFERENCIA: day,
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
