import { z } from 'zod';
import { isStalePayroll } from './benefit-rows.js';
import type { PaymentData, PayrollTotals, SalaryLinkedAmount } from './rm-source.js';
import { sqlDay } from './sql-day.js';

// Único lugar que conhece as colunas da consulta de pagamento e os códigos do cadastro. O tipo de contrato e a forma de
// recebimento param aqui: só dizem o que pode ser mostrado.

/** CODRECEBIMENTO de quem recebe por mês. Nos outros (hora, dia), SALARIO é outra coisa */
const MONTHLY_PAY = 'M';
/** CODTIPO com depósito de FGTS de 8%. Outros contratos têm outra alíquota, ou nenhuma */
const STANDARD_FGTS_TYPES = ['N', 'R'];
const FGTS_PERCENT = 8;
/** Diferença aceita entre o valor líquido e créditos menos descontos */
const TOTALS_TOLERANCE_CENTS = 1;

// Nenhum destes valores é negativo na folha: se vier, a leitura não é confiável
export const money = z.number().min(0).nullable();
const code = z.string().trim().nullable();

const rowSchema = z.object({
  DATA_ADMISSAO: sqlDay.nullable(),
  SALARIO: money,
  CODTIPO: code,
  CODRECEBIMENTO: code,
  BANCO: code,
  // Os três são nulos quando não há folha paga
  ANOCOMP: z.number().int().min(2000).max(9999).nullable(),
  MESCOMP: z.number().int().min(1).max(12).nullable(),
  DATA_PAGAMENTO: sqlDay.nullable(),
  PROVENTOS: money,
  DESCONTOS: money,
  LIQUIDO: money,
  INSS: money,
  IRRF: money,
  BASEFGTS: money,
});

type PaymentRow = z.infer<typeof rowSchema>;

const linked = (amount: number | null): SalaryLinkedAmount | null =>
  amount === null ? null : { amount, isSalaryLinked: true };

/** Salário e base do FGTS zerados não dizem nada: melhor não mostrar */
const positive = (amount: number | null) => (amount !== null && amount > 0 ? amount : null);

/** Null quando falta algum ou quando créditos menos descontos não dá o valor líquido */
export function toTotals({
  PROVENTOS: credits,
  DESCONTOS: deductions,
  LIQUIDO: net,
}: Pick<PaymentRow, 'PROVENTOS' | 'DESCONTOS' | 'LIQUIDO'>): PayrollTotals | null {
  if (credits === null || deductions === null || net === null) return null;
  const differenceCents = Math.round((credits - deductions - net) * 100);
  if (Math.abs(differenceCents) > TOTALS_TOLERANCE_CENTS) return null;
  return { credits, deductions, net, isSalaryLinked: true };
}

/** 8% da base, arredondado no centavo */
function toFgtsDeposit({ CODTIPO, BASEFGTS }: PaymentRow): number | null {
  const base = positive(BASEFGTS);
  if (base === null || CODTIPO === null || !STANDARD_FGTS_TYPES.includes(CODTIPO)) return null;
  return Math.round(base * FGTS_PERCENT) / 100;
}

/** Undefined quando a folha vem pela metade */
function toPayroll(row: PaymentRow, today: string): PaymentData['payroll'] | undefined {
  const { ANOCOMP: payrollYear, MESCOMP: payrollMonth, DATA_PAGAMENTO: paymentDate } = row;
  if (payrollYear === null && payrollMonth === null && paymentDate === null) return null;
  if (payrollYear === null || payrollMonth === null || paymentDate === null) return undefined;
  if (isStalePayroll(payrollYear, payrollMonth, today)) return { payrollStatus: 'stale', payrollYear, payrollMonth };
  return {
    payrollStatus: 'recent',
    payrollYear,
    payrollMonth,
    paymentDate,
    totals: toTotals(row),
    inss: linked(row.INSS),
    incomeTax: linked(row.IRRF),
    fgtsDeposit: linked(toFgtsDeposit(row)),
  };
}

/**
 * Traduz a linha da consulta; undefined se algo estiver fora do formato. Mais de uma linha quer dizer banco ou folha
 * repetidos, e não dá para saber qual vale. O erro do zod não sai daqui: pode citar dados. today: YYYY-MM-DD.
 */
export function toPaymentData(rows: readonly unknown[], today: string): PaymentData | undefined {
  const parsed = z.array(rowSchema).length(1).safeParse(rows);
  if (!parsed.success) return undefined;
  const [row] = parsed.data;
  const payroll = toPayroll(row, today);
  if (payroll === undefined) return undefined;
  return {
    admissionDate: row.DATA_ADMISSAO,
    salary: linked(row.CODRECEBIMENTO === MONTHLY_PAY ? positive(row.SALARIO) : null),
    bank: row.BANCO ? { name: row.BANCO, isSalaryLinked: true } : null,
    payroll,
  };
}
