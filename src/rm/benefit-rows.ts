import { z } from 'zod';
import type { PayrollBenefits } from './rm-source.js';
import { sqlDay } from './sql-day.js';

// Único lugar que conhece as colunas da consulta de benefícios e os códigos dos eventos da folha.
// O que vale é o código: a descrição (DESCRICAO) muda entre as empresas e não é lida.

const EVENT = {
  foodAllowance: '0277',
  mealAllowance: '0329',
  transportDeduction: '0006',
  transportAllowance: '0032',
  dentalPlanOwn: '0257',
  dentalPlanDependents: '0386',
  attendanceBonus: '0399',
  lifeInsurance: '0441',
  otherLifeInsurance: '0442',
} as const;

const rowSchema = z.object({
  CODEVENTO: z.string().trim().pipe(z.enum(Object.values(EVENT))),
  ANOCOMP: z.number().int().min(2000).max(9999),
  MESCOMP: z.number().int().min(1).max(12),
  DATA_PAGAMENTO: sqlDay,
  // Nenhum destes valores é negativo na folha: se vier, a leitura não é confiável
  VALOR: z.number().min(0),
});

/** Uma folha com mais meses que isso, em relação ao mês atual, não é mostrada */
export const MAX_PAYROLL_AGE_MONTHS = 2;

/** today: YYYY-MM-DD */
export function isStalePayroll(payrollYear: number, payrollMonth: number, today: string): boolean {
  const [year, month] = today.split('-').map(Number) as [number, number];
  return (year - payrollYear) * 12 + month - payrollMonth > MAX_PAYROLL_AGE_MONTHS;
}

/**
 * Traduz as linhas da consulta, todas da mesma folha; undefined se algo estiver fora do formato. O erro do zod não sai
 * daqui: pode citar dados. today: YYYY-MM-DD.
 */
export function toPayrollBenefits(rows: readonly unknown[], today: string): PayrollBenefits | undefined {
  const parsed = z.array(rowSchema).min(1).safeParse(rows);
  if (!parsed.success) return undefined;
  const [first] = parsed.data;
  const { ANOCOMP: payrollYear, MESCOMP: payrollMonth } = first;
  const isSamePayroll = parsed.data.every((row) => row.ANOCOMP === payrollYear && row.MESCOMP === payrollMonth);
  const amounts = new Map(parsed.data.map((row) => [row.CODEVENTO, row.VALOR]));
  if (!isSamePayroll || amounts.size < parsed.data.length) return undefined;

  if (isStalePayroll(payrollYear, payrollMonth, today)) return { payrollStatus: 'stale', payrollYear, payrollMonth };

  const amountOf = (code: (typeof EVENT)[keyof typeof EVENT]) => amounts.get(code) ?? null;
  const attendanceBonus = amountOf(EVENT.attendanceBonus);
  return {
    payrollStatus: 'recent',
    payrollYear,
    payrollMonth,
    paymentDate: parsed.data.map((row) => row.DATA_PAGAMENTO).sort().at(-1)!,
    foodAllowance: amountOf(EVENT.foodAllowance),
    mealAllowance: amountOf(EVENT.mealAllowance),
    transportAllowance: amountOf(EVENT.transportAllowance),
    transportDeduction: amountOf(EVENT.transportDeduction),
    dentalPlanOwn: amountOf(EVENT.dentalPlanOwn),
    dentalPlanDependents: amountOf(EVENT.dentalPlanDependents),
    attendanceBonus: attendanceBonus === null ? null : { amount: attendanceBonus, isSalaryLinked: true },
    // O valor do seguro para aqui
    hasLifeInsurance: [EVENT.lifeInsurance, EVENT.otherLifeInsurance].some((code) => (amountOf(code) ?? 0) > 0),
  };
}
