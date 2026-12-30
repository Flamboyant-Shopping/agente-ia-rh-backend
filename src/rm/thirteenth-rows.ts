import { z } from 'zod';
import { money, toTotals } from './payment-rows.js';
import type { ThirteenthInstallment, ThirteenthSalary } from './rm-source.js';
import { sqlDay } from './sql-day.js';

// Único lugar que conhece as colunas da consulta do 13º

const flag = z.union([z.literal(0), z.literal(1)]);

/** Uma folha de 13º: novembro ou dezembro */
const rowSchema = z.object({
  ANOCOMP: z.number().int().min(2000).max(9999),
  MESCOMP: z.union([z.literal(11), z.literal(12)]),
  DATA_PAGAMENTO: sqlDay,
  TEM_PRIMEIRA: flag,
  TEM_SEGUNDA: flag,
  PROVENTOS: money,
  DESCONTOS: money,
  LIQUIDO: money,
});

type ThirteenthRow = z.infer<typeof rowSchema>;

function toInstallment(row: ThirteenthRow | undefined): ThirteenthInstallment | null {
  if (!row) return null;
  const totals = toTotals(row);
  return totals && { net: { amount: totals.net, isSalaryLinked: true }, paymentDate: row.DATA_PAGAMENTO };
}

/** Null se alguma folha do ano não disser qual é a parcela, repetir a parcela de outra ou não fechar a conta */
function toInstallments(rows: ThirteenthRow[]): ThirteenthSalary['installments'] {
  const firsts = rows.filter((row) => row.TEM_PRIMEIRA === 1);
  const seconds = rows.filter((row) => row.TEM_SEGUNDA === 1);
  const isClear = rows.every((row) => row.TEM_PRIMEIRA !== row.TEM_SEGUNDA && toTotals(row) !== null);
  if (!isClear || firsts.length > 1 || seconds.length > 1) return null;
  return { first: toInstallment(firsts[0]), second: toInstallment(seconds[0]) };
}

/**
 * Traduz as linhas da consulta, só do ano mais recente; undefined se algo estiver fora do formato. O erro do zod não sai
 * daqui: pode citar dados
 */
export function toThirteenthSalary(rows: readonly unknown[]): ThirteenthSalary | undefined {
  const parsed = z.array(rowSchema).min(1).safeParse(rows);
  if (!parsed.success) return undefined;
  const year = Math.max(...parsed.data.map((row) => row.ANOCOMP));
  return { year, installments: toInstallments(parsed.data.filter((row) => row.ANOCOMP === year)) };
}
