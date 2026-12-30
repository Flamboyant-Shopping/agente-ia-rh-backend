import { messages, type UnsafePayment } from '../pipeline/messages.js';
import type { FixedPayment, QueriedPayment } from '../pipeline/payment-question.js';
import { formatMoney, formatPayrollMonth } from './benefit-reply.js';
import type {
  PaymentData,
  RecentPaymentPayroll,
  RmResult,
  SalaryLinkedAmount,
  ThirteenthInstallment,
  ThirteenthSalary,
} from './rm-source.js';
import { formatDate } from './vacation-reply.js';

// Monta a resposta sobre o pagamento e o cadastro da própria pessoa, só com os textos fixos de messages.ts e só do que ela
// perguntou

const texts = messages.payment;

export interface PaymentReply {
  text: string;
  /** O dado perguntado foi mostrado */
  hasData: boolean;
}

const shown = (text: string): PaymentReply => ({ text, hasData: true });
const notShown = (text: string): PaymentReply => ({ text, hasData: false });
const unsafe = (item: UnsafePayment, name?: string) => notShown(texts.unsafe(item, name));

const withClosing = (text: string) => `${text}\n\n${texts.closing}`;

/** Anos e meses completos entre dois dias YYYY-MM-DD; undefined se a admissão ainda não chegou */
export function tenureBetween(admissionDate: string, today: string): { years: number; months: number } | undefined {
  if (admissionDate > today) return undefined;
  const [startYear, startMonth, startDay] = admissionDate.split('-').map(Number) as [number, number, number];
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const total = (year - startYear) * 12 + month - startMonth - (day < startDay ? 1 : 0);
  return { years: Math.floor(total / 12), months: total % 12 };
}

function replyToTenure(admissionDate: string | null, today: string, name?: string): PaymentReply {
  const tenure = admissionDate === null ? undefined : tenureBetween(admissionDate, today);
  if (admissionDate === null || !tenure) return unsafe('tenure', name);
  return shown(texts.tenure(formatDate(admissionDate), tenure.years, tenure.months, name));
}

/** O nome do banco pode já começar por "Banco" e terminar em ponto ("S.A.") */
function replyToBank(bank: PaymentData['bank'], name?: string): PaymentReply {
  if (!bank) return notShown(texts.bankMissing(name));
  const bankName = bank.name.replace(/\.$/, '');
  return shown(texts.bank(/^banco\b/i.test(bankName) ? bankName : `banco ${bankName}`, name));
}

function replyToDeduction(
  deduction: 'inss' | 'income-tax',
  value: SalaryLinkedAmount | null,
  month: string,
  name?: string,
): PaymentReply {
  if (!value) return unsafe(deduction, name);
  return shown(
    value.amount === 0
      ? texts.noDeduction(deduction, month, name)
      : texts.deduction(deduction, formatMoney(value.amount), month, name),
  );
}

/** Assuntos que dependem de uma folha recente */
function replyToPayroll(
  payroll: RecentPaymentPayroll,
  question: Exclude<QueriedPayment, 'salary' | 'bank' | 'tenure'>,
  name?: string,
): PaymentReply {
  const month = formatPayrollMonth(payroll);
  switch (question) {
    case 'last-payment': {
      const { totals } = payroll;
      if (!totals) return unsafe('totals', name);
      return shown(
        [
          texts.lastPaymentOpening(month, formatDate(payroll.paymentDate), name),
          texts.totalCredits(formatMoney(totals.credits)),
          texts.totalDeductions(formatMoney(totals.deductions)),
          texts.netAmount(formatMoney(totals.net)),
        ].join('\n'),
      );
    }
    case 'inss':
      return replyToDeduction('inss', payroll.inss, month, name);
    case 'income-tax':
      return replyToDeduction('income-tax', payroll.incomeTax, month, name);
    case 'fgts':
      return payroll.fgtsDeposit
        ? shown(texts.fgtsDeposit(formatMoney(payroll.fgtsDeposit.amount), month, name))
        : unsafe('fgts', name);
    case 'payment-date':
      return shown(texts.paymentDate(month, formatDate(payroll.paymentDate), name));
  }
}

function replyTo(data: PaymentData, question: QueriedPayment, today: string, name?: string): PaymentReply {
  switch (question) {
    case 'salary':
      return data.salary ? shown(texts.salary(formatMoney(data.salary.amount), name)) : unsafe('salary', name);
    case 'bank':
      return replyToBank(data.bank, name);
    case 'tenure':
      return replyToTenure(data.admissionDate, today, name);
    default:
      return data.payroll?.payrollStatus === 'recent'
        ? replyToPayroll(data.payroll, question, name)
        : notShown(texts.noRecentPayroll);
  }
}

/**
 * Sem o nome quando a resposta vai no mesmo balão da confirmação, que já chama a pessoa por ele. today: dia de Brasília, em
 * YYYY-MM-DD
 */
export function toPaymentReply(
  result: RmResult<PaymentData>,
  question: QueriedPayment,
  today: string,
  name?: string,
): PaymentReply {
  if (result.status === 'unavailable') return notShown(texts.unavailable);
  if (result.status === 'not-found') return notShown(withClosing(texts.notFound(name)));
  const { text, hasData } = replyTo(result.data, question, today, name);
  return { text: withClosing(text), hasData };
}

const installmentLine = (installment: 'first' | 'second', { net, paymentDate }: ThirteenthInstallment) =>
  texts.thirteenthInstallment(installment, formatMoney(net.amount), formatDate(paymentDate));

/** 13º, só com o que já foi pago. today: dia de Brasília, em YYYY-MM-DD */
export function toThirteenthSalaryReply(result: RmResult<ThirteenthSalary>, today: string, name?: string): PaymentReply {
  if (result.status === 'unavailable') return notShown(texts.thirteenthUnavailable);
  if (result.status === 'not-found') return notShown(withClosing(texts.thirteenthNotFound(name)));
  const { year, installments } = result.data;
  if (!installments) return notShown(withClosing(texts.unsafe('thirteenth-salary', name)));
  const { first, second } = installments;
  const lines = [
    texts.thirteenthOpening(year, name),
    first ? installmentLine('first', first) : texts.firstInstallmentMissing,
    second ? installmentLine('second', second) : texts.secondInstallmentMissing,
  ].join('\n');
  const currentYear = Number(today.slice(0, 4));
  return shown(withClosing(year < currentYear ? `${lines}\n\n${texts.thirteenthYearMissing(currentYear)}` : lines));
}

/** Assuntos com texto fixo, que não consultam o RM */
export const toFixedPaymentReply = (question: FixedPayment, name?: string): string =>
  withClosing(question === 'fgts-balance' ? texts.fgtsBalance(name) : texts.bankAccount(name));
