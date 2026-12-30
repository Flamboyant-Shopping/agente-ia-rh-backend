import type { Benefit, QueriedBenefits, RequestedBenefits } from '../pipeline/benefit-question.js';
import { messages } from '../pipeline/messages.js';
import type { PayrollBenefits, RecentPayroll, RmResult } from './rm-source.js';

// Monta a resposta sobre os benefícios da própria pessoa, só com os textos fixos de messages.ts e só do que ela perguntou

const texts = messages.benefits;

const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** "novembro de 2026" */
export const formatPayrollMonth = ({ payrollYear, payrollMonth }: { payrollYear: number; payrollMonth: number }) =>
  `${MONTHS[payrollMonth - 1]} de ${payrollYear}`;

/** "R$ 1.222,00", com espaço comum: o do formato de moeda é outro caractere */
export const formatMoney = (amount: number) =>
  `R$ ${amount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Zerado é o mesmo que sem lançamento */
const hasAmount = (amount: number | null): amount is number => amount !== null && Math.round(amount * 100) > 0;

const lineOf = (line: (amount: string) => string, amount: number | null) =>
  hasAmount(amount) ? [line(formatMoney(amount))] : [];

/** Lista com a abertura; undefined sem nenhuma linha */
const list = (opening: string, lines: string[]) => (lines.length > 0 ? [opening, ...lines].join('\n') : undefined);

/** Undefined quando o benefício não está na folha */
function describe(payroll: RecentPayroll, benefit: Benefit, month: string, name?: string): string | undefined {
  switch (benefit) {
    case 'food':
      return list(texts.allowanceOpening(benefit, month, name), lineOf(texts.foodAllowance, payroll.foodAllowance));
    case 'meal':
      return list(texts.allowanceOpening(benefit, month, name), lineOf(texts.mealAllowance, payroll.mealAllowance));
    case 'transport':
      return list(texts.allowanceOpening(benefit, month, name), [
        ...lineOf(texts.transportAllowance, payroll.transportAllowance),
        ...lineOf(texts.transportDeduction, payroll.transportDeduction),
      ]);
    case 'dental':
      return list(texts.dentalOpening(month, name), [
        ...lineOf(texts.dentalPlanOwn, payroll.dentalPlanOwn),
        ...lineOf(texts.dentalPlanDependents, payroll.dentalPlanDependents),
      ]);
    case 'attendance': {
      const amount = payroll.attendanceBonus?.amount ?? null;
      return hasAmount(amount) ? texts.attendance(formatMoney(amount), month, name) : undefined;
    }
    case 'life-insurance':
      return payroll.hasLifeInsurance ? texts.lifeInsurance(month, name) : undefined;
  }
}

/** Vale alimentação e vale refeição numa lista só, com o total. Só quando os dois estão na folha */
function describeFoodAndMeal({ foodAllowance, mealAllowance }: RecentPayroll, month: string, name?: string): string {
  return [
    texts.foodAndMealOpening(month, name),
    ...lineOf(texts.foodAllowance, foodAllowance),
    ...lineOf(texts.mealAllowance, mealAllowance),
    texts.foodAndMealTotal(formatMoney((foodAllowance ?? 0) + (mealAllowance ?? 0))),
  ].join('\n');
}

export interface BenefitReply {
  text: string;
  /** Algum dos benefícios perguntados está na folha */
  hasData: boolean;
}

/** Um benefício só. Vale alimentação e vale refeição avisam quando o outro está na folha */
function replyToOne(payroll: RecentPayroll, benefit: Benefit, month: string, name?: string): BenefitReply {
  const description = describe(payroll, benefit, month, name);
  const other = benefit === 'food' ? 'meal' : benefit === 'meal' ? 'food' : undefined;
  const hasOther = other !== undefined && describe(payroll, other, month) !== undefined;
  if (description === undefined) {
    const text = hasOther
      ? texts.onlyOtherInPayroll(benefit, other, month, name)
      : texts.notInPayroll([benefit], month, name);
    return { text, hasData: false };
  }
  return { text: hasOther ? `${description}\n\n${texts.alsoInPayroll(other)}` : description, hasData: true };
}

/** Mais de um vale: um trecho para cada um que está na folha e, no fim, os que não estão */
function replyToMany(payroll: RecentPayroll, benefits: readonly Benefit[], month: string, name?: string): BenefitReply {
  const present = benefits.filter((benefit) => describe(payroll, benefit, month) !== undefined);
  if (present.length === 0) return { text: texts.notInPayroll(benefits, month, name), hasData: false };
  const hasFoodAndMeal = present.includes('food') && present.includes('meal');
  const separate = hasFoodAndMeal ? present.filter((benefit) => benefit !== 'food' && benefit !== 'meal') : present;
  // Só o primeiro trecho chama a pessoa pelo nome
  const sections = [
    ...(hasFoodAndMeal ? [describeFoodAndMeal(payroll, month, name)] : []),
    ...separate.map((benefit, index) =>
      describe(payroll, benefit, month, index === 0 && !hasFoodAndMeal ? name : undefined),
    ),
  ];
  const missing = benefits.filter((benefit) => !present.includes(benefit));
  const text = sections.join('\n\n');
  return { text: missing.length > 0 ? `${text}\n${texts.missingInPayroll(missing)}` : text, hasData: true };
}

/**
 * Todos os benefícios da folha, um por linha. O plano odontológico junta o desconto da pessoa e o dos dependentes. Sem a
 * assiduidade, a resposta é a mesma para quem recebe e para quem não recebe: nem a falta dela é dita
 */
function replyToAll(payroll: RecentPayroll, month: string, hidesAttendance: boolean, name?: string): BenefitReply {
  const { transportAllowance, transportDeduction, attendanceBonus } = payroll;
  const amountText = (amount: number | null) => (hasAmount(amount) ? formatMoney(amount) : undefined);
  const hasTransport = hasAmount(transportAllowance) || hasAmount(transportDeduction);
  const description = list(texts.allOpening(month, name), [
    ...lineOf(texts.foodAllowance, payroll.foodAllowance),
    ...lineOf(texts.mealAllowance, payroll.mealAllowance),
    ...(hasTransport ? [texts.transportSummary(amountText(transportAllowance), amountText(transportDeduction))] : []),
    ...lineOf(texts.dentalSummary, (payroll.dentalPlanOwn ?? 0) + (payroll.dentalPlanDependents ?? 0)),
    ...(hidesAttendance ? [] : lineOf(texts.attendanceSummary, attendanceBonus?.amount ?? null)),
    ...(payroll.hasLifeInsurance ? [texts.lifeInsuranceSummary] : []),
  ]);
  if (hidesAttendance) {
    return description === undefined
      ? { text: texts.howToSeeAttendance, hasData: false }
      : { text: `${description}\n${texts.allNotice}\n${texts.howToSeeAttendance}`, hasData: true };
  }
  return description === undefined
    ? { text: texts.notInPayroll('all', month, name), hasData: false }
    : { text: `${description}\n${texts.allNotice}`, hasData: true };
}

function replyTo(
  payroll: RecentPayroll,
  benefits: RequestedBenefits,
  month: string,
  hidesAttendance: boolean,
  name?: string,
): BenefitReply {
  if (benefits === 'all') return replyToAll(payroll, month, hidesAttendance, name);
  return benefits.length === 1
    ? replyToOne(payroll, benefits[0], month, name)
    : replyToMany(payroll, benefits, month, name);
}

/**
 * Sem o nome quando a resposta vai no mesmo balão da confirmação, que já chama a pessoa por ele. hidesAttendance: na lista de
 * todos, a assiduidade fica de fora, porque é ligada ao salário e a confirmação não é recente
 */
export function toBenefitReply(
  result: RmResult<PayrollBenefits>,
  question: QueriedBenefits,
  name?: string,
  { hidesAttendance = false }: { hidesAttendance?: boolean } = {},
): BenefitReply {
  const benefits: RequestedBenefits = question === 'life-insurance-amount' ? ['life-insurance'] : question;
  if (result.status === 'unavailable') return { text: texts.unavailable(benefits), hasData: false };
  const withClosing = (text: string) => `${text}\n\n${texts.closing}`;
  if (result.status === 'not-found') return { text: withClosing(texts.notFound(benefits, name)), hasData: false };
  const { data } = result;
  if (data.payrollStatus === 'stale') return { text: withClosing(texts.stalePayroll), hasData: false };
  const month = formatPayrollMonth(data);
  if (question === 'life-insurance-amount' && data.hasLifeInsurance) {
    return { text: withClosing(texts.lifeInsuranceAmount(month, name)), hasData: true };
  }
  const { text, hasData } = replyTo(data, benefits, month, hidesAttendance, name);
  return { text: withClosing(text), hasData };
}
