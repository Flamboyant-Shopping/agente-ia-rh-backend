import {
  findAllowanceChoice,
  findOwnBenefitQuestion,
  namedAllowances,
  toKnownText,
  type Benefit,
  type BenefitQuestion,
} from './benefit-question.js';
import { findOwnPaymentQuestion, type PaymentQuestion } from './payment-question.js';
import type { PrivateSubject } from './sessions.js';
import { isOwnVacationQuestion } from './vacation-question.js';

// Reconhece qualquer pergunta da pessoa sobre os próprios dados, sem IA e sem consultar nada: férias, benefícios, pagamento
// e 13º, e as respostas curtas que só valem na mensagem seguinte. Quem responde é a camada 4

export type OwnDataQuestion =
  | { subject: 'vacation' }
  | { subject: 'benefits'; question: BenefitQuestion }
  /** Também o 13º */
  | { subject: 'payment'; question: PaymentQuestion };

/**
 * Assuntos que mostram um dado ligado ao salário (isSalaryLinked, em rm/rm-source.ts). A data do pagamento e a de admissão não
 * mostram valor nenhum, e as duas últimas têm texto fixo. Assunto novo só compila com a escolha feita aqui
 */
const IS_SALARY_LINKED: Record<PaymentQuestion, boolean> = {
  salary: true,
  'last-payment': true,
  inss: true,
  'income-tax': true,
  fgts: true,
  bank: true,
  'thirteenth-salary': true,
  'payment-date': false,
  tenure: false,
  'fgts-balance': false,
  'bank-account': false,
};

/**
 * A resposta só pode sair com uma confirmação recente (hasRecentVerification). A lista de todos os benefícios não precisa:
 * fora do prazo, sai sem a assiduidade
 */
export function needsRecentVerification(asked: OwnDataQuestion): boolean {
  if (asked.subject === 'vacation') return false;
  if (asked.subject === 'payment') return IS_SALARY_LINKED[asked.question];
  return typeof asked.question !== 'string' && asked.question.includes('attendance');
}

const FOLLOW_UP_VOCABULARY = new Set(
  [
    'e o a os as de do da meu minha meus minhas separado separada separados separadas',
    'vale vales alimentacao mercado supermercado va refeicao restaurante vr transporte vt onibus ticket',
    'plano odontologico odonto dental assiduidade seguro vida',
    'salario liquido inss imposto renda irrf ir fgts ferias decimo terceiro 13 13o',
  ]
    .join(' ')
    .split(' '),
);
const CORRECTABLE_FOLLOW_UPS = [
  'alimentacao', 'refeicao', 'transporte', 'odontologico', 'assiduidade', 'seguro', 'salario', 'liquido', 'imposto', 'ferias',
];

const OTHER_BENEFITS: [Benefit, RegExp][] = [
  ['dental', /\b(odontologico|odonto|dental)\b/],
  ['attendance', /\bassiduidade\b/],
  ['life-insurance', /\bseguro de vida\b/],
];

const CITED_PAYMENTS: [PaymentQuestion, RegExp][] = [
  ['thirteenth-salary', /\b(13o?|decimo terceiro)\b/],
  ['last-payment', /\bliquido\b/],
  ['income-tax', /\b(imposto de renda|irrf|ir)\b/],
  ['inss', /\binss\b/],
  ['fgts', /\bfgts\b/],
  // "13º salário", "salário líquido" e "líquido do meu salário" são os dois primeiros
  ['salary', /(?<!\b(?:13o?|terceiro|liquido d[eo](?: meu)?) )\bsalario\b(?! liquido)/],
];

/** "E o plano?" pode ser o de saúde, que é da base */
const OTHER_PLAN = /\bplano\b(?! (odontologico|odonto|dental)\b)/;

function citedBenefits(text: string): BenefitQuestion | undefined {
  const others = OTHER_BENEFITS.filter(([, pattern]) => pattern.test(text)).map(([benefit]) => benefit);
  const cited: Benefit[] = [...namedAllowances(text), ...others];
  if (cited.length > 0) return cited;
  return /\bvales?\b/.test(text) ? 'which-allowance' : undefined;
}

/**
 * Continuação curta de uma resposta com dados da pessoa: "e refeição?", "e o INSS?", "e as férias?". Começa com "e", tem
 * todas as palavras na lista fechada e cita um assunto só: em "e o do João?", o nome basta para não consultar
 */
export function findOwnDataFollowUp(text: string): OwnDataQuestion | undefined {
  const followUp = toKnownText(text, FOLLOW_UP_VOCABULARY, CORRECTABLE_FOLLOW_UPS);
  if (followUp === undefined || !followUp.startsWith('e ') || OTHER_PLAN.test(followUp)) return undefined;
  const benefits = citedBenefits(followUp);
  const cited: OwnDataQuestion[] = [
    ...(/\bferias\b/.test(followUp) ? [{ subject: 'vacation' } as const] : []),
    ...(benefits ? [{ subject: 'benefits', question: benefits } as const] : []),
    ...CITED_PAYMENTS.filter(([, pattern]) => pattern.test(followUp)).map(
      ([question]) => ({ subject: 'payment', question }) as const,
    ),
  ];
  return cited.length === 1 ? cited[0] : undefined;
}

interface QuestionContext {
  /** Assunto da pergunta anterior, quando ela era reservada (previousPrivateSubject) */
  previous?: PrivateSubject;
  /** Escrita antes da identificação: ali, só "vale" já é uma pergunta */
  wasPending?: boolean;
}

function findChoice(text: string, { previous, wasPending }: QuestionContext): BenefitQuestion | undefined {
  const choice = findAllowanceChoice(text);
  return previous === 'which-allowance' || (wasPending && choice === 'which-allowance') ? choice : undefined;
}

/** Undefined quando a pergunta não é sobre os dados de quem escreve. Recebe o texto normalizado */
export function findOwnDataQuestion(text: string, context: QuestionContext): OwnDataQuestion | undefined {
  if (isOwnVacationQuestion(text)) return { subject: 'vacation' };
  const benefits = findChoice(text, context) ?? findOwnBenefitQuestion(text);
  if (benefits) return { subject: 'benefits', question: benefits };
  const payment = findOwnPaymentQuestion(text);
  if (payment) return { subject: 'payment', question: payment };
  const isAfterAnswer = context.previous !== undefined && context.previous !== 'which-allowance';
  return isAfterAnswer ? findOwnDataFollowUp(text) : undefined;
}
