import { toKnownWord, withoutCourtesy } from './vacation-question.js';

// Reconhece a pergunta da pessoa sobre os próprios benefícios, sem IA. Mesma regra de vacation-question.ts: a intenção e
// todas as palavras na lista fechada do assunto. Na dúvida, não reconhece: a mensagem segue a esteira.
// Um nome, "quando", "cartão", "saldo", "faltar", "direito" ou "saúde" ficam fora das listas e bastam para não consultar o RM.

/** food: vale alimentação (mercado); meal: vale refeição (restaurante); transport: vale transporte */
export type Allowance = 'food' | 'meal' | 'transport';
export type Benefit = Allowance | 'dental' | 'attendance' | 'life-insurance';

/** Os benefícios perguntados; all: todos os que aparecem na folha */
export type RequestedBenefits = readonly Benefit[] | 'all';

/** Perguntas respondidas com a folha. life-insurance-amount: o valor ou o desconto do seguro de vida, que nunca é mostrado */
export type QueriedBenefits = RequestedBenefits | 'life-insurance-amount';

/** which-allowance: a pessoa escreveu só "vale", e o agente pergunta qual */
export type BenefitQuestion = QueriedBenefits | 'which-allowance';

const ALL_ALLOWANCES: readonly Allowance[] = ['food', 'meal', 'transport'];

const ALLOWANCE_WORDS: [Allowance, RegExp][] = [
  ['food', /\b(alimentacao|mercado|supermercado|va)\b/],
  ['meal', /\b(refeicao|restaurante|vr)\b/],
  ['transport', /\b(transporte|vt|onibus)\b/],
];

/** Vales citados. O cartão Ticket, sem mais nada, é o do vale alimentação e do vale refeição */
export function namedAllowances(question: string): Allowance[] {
  const named = ALLOWANCE_WORDS.filter(([, words]) => words.test(question)).map(([allowance]) => allowance);
  return named.length === 0 && /\bticket\b/.test(question) ? ['food', 'meal'] : named;
}

const DIVISION = /\b(dividid[oa]|divisao)\b/;

/** A divisão só existe entre o vale alimentação e o vale refeição */
function toAllowanceQuestion(question: string): BenefitQuestion {
  if (DIVISION.test(question)) return ['food', 'meal'];
  const named = namedAllowances(question);
  return named.length > 0 ? named : 'which-allowance';
}

interface BenefitRule {
  toQuestion: (question: string) => BenefitQuestion;
  /** Precisa estar na pergunta */
  name: RegExp;
  intent: RegExp;
  /** Além das palavras comuns */
  words: string;
  /** Aceitas com um erro de digitação. Nunca um verbo: "recebe" viraria "recebo", e a pergunta seria de outra pessoa */
  correctable: string[];
}

const COMMON_WORDS = 'eu meu meus minha minhas o a os as de do da dos das no na em e por mes esse este nesse neste folha';
const AMOUNT_WORDS = 'quanto qual valor';
const AMOUNT = /\b(quanto|valor)\b/;

const RULES: BenefitRule[] = [
  {
    toQuestion: () => 'all',
    // Só no plural: "o meu benefício" costuma ser o vale. O singular está na lista para não ser corrigido para o plural
    name: /\bbeneficios\b/,
    intent: /\b(quais|quanto|valor)\b/,
    words: `${AMOUNT_WORDS} quais que sao total beneficio beneficios tenho recebo`,
    correctable: ['quais', 'quanto', 'valor', 'beneficios'],
  },
  {
    toQuestion: () => ALL_ALLOWANCES,
    name: /\bvales?\b/,
    // "Qual vale eu tenho?", e não "qual o valor do vale que eu tenho?"
    intent: /\b(qual|quais|que)( sao)?( os?)?( meus)? vales?\b/,
    words: 'qual quais que sao vale vales tenho recebo',
    correctable: ['quais'],
  },
  {
    toQuestion: toAllowanceQuestion,
    name: /\b(vale|va|vr|ticket)\b/,
    intent: /\b(quanto|valor|dividid[oa]|divisao)\b/,
    // Sem "desconta" (a base responde) e sem "tenho" ("quanto eu tenho no vale" é o saldo do cartão)
    words: `${AMOUNT_WORDS} vale va vr ticket alimentacao refeicao mercado supermercado restaurante recebo recebi ganho ganhei como esta dividido dividida divisao`,
    correctable: ['quanto', 'valor', 'alimentacao', 'refeicao'],
  },
  {
    toQuestion: () => ['transport'],
    name: /\b(vale transporte|vt)\b/,
    intent: AMOUNT,
    words: `${AMOUNT_WORDS} vale vt transporte recebo recebi ganho pago paguei desconta descontam descontado descontaram desconto descontos entregue`,
    correctable: ['quanto', 'valor', 'transporte'],
  },
  {
    toQuestion: () => ['dental'],
    name: /\b(odontologico|odonto|dental)\b/,
    intent: AMOUNT,
    words: `${AMOUNT_WORDS} plano odontologico odonto dental dependente dependentes pago paguei desconta descontam descontado descontaram desconto descontos`,
    correctable: ['quanto', 'valor', 'odontologico'],
  },
  {
    toQuestion: () => ['attendance'],
    name: /\bassiduidade\b/,
    // "Recebo assiduidade?" pode ser sobre a regra; "recebi", não
    intent: /\b(quanto|valor|recebi|ganhei)\b/,
    words: `${AMOUNT_WORDS} assiduidade recebo recebi ganho ganhei`,
    correctable: ['quanto', 'valor', 'assiduidade'],
  },
  {
    toQuestion: () => ['life-insurance'],
    name: /\bseguro de vida\b/,
    intent: /\b(tenho|possuo)\b/,
    words: 'um tenho possuo seguro vida empresa pela',
    correctable: ['seguro'],
  },
  {
    toQuestion: () => 'life-insurance-amount',
    name: /\bseguro de vida\b/,
    intent: /\b(quanto|valor|descont\w*)\b/,
    // O salário só aparece como o lugar do desconto: "o desconto do seguro de vida no meu último salário"
    words: `${AMOUNT_WORDS} seguro vida foi pago paguei desconta descontam descontou descontado descontaram desconto descontos salario pagamento ultimo ultima`,
    correctable: ['quanto', 'valor', 'seguro', 'salario'],
  },
];

const PREPARED_RULES = RULES.map((rule) => ({
  ...rule,
  vocabulary: new Set(`${COMMON_WORDS} ${rule.words}`.split(' ')),
}));

/** Diz que o benefício é de quem escreve. "É pago" não é a primeira pessoa */
const FIRST_PERSON = /\b(eu|meus?|minhas?|recebo|recebi|ganho|ganhei|(?<!\be )pago|paguei|tenho|possuo)\b/;

/** O texto sem cortesias e com os erros simples corrigidos; undefined se alguma palavra estiver fora da lista */
export function toKnownText(
  text: string,
  vocabulary: ReadonlySet<string>,
  correctable: readonly string[],
): string | undefined {
  const words = withoutCourtesy(text)
    .split(' ')
    .map((word) => toKnownWord(word, vocabulary, correctable));
  return words.includes(undefined) ? undefined : words.join(' ');
}

/** "Meu vale", sem mais nada além de cortesias, como "quero ver o meu vale" */
const ONLY_MY_ALLOWANCE = /^(o )?meu vale$/;

/** Undefined quando a pergunta não é sobre um benefício de quem escreve. Recebe o texto normalizado */
export function findOwnBenefitQuestion(text: string): BenefitQuestion | undefined {
  if (ONLY_MY_ALLOWANCE.test(withoutCourtesy(text))) return 'which-allowance';
  for (const { toQuestion, name, intent, vocabulary, correctable } of PREPARED_RULES) {
    const question = toKnownText(text, vocabulary, correctable);
    if (question && name.test(question) && intent.test(question) && FIRST_PERSON.test(question)) return toQuestion(question);
  }
  return undefined;
}

const CHOICE_VOCABULARY = new Set(
  [
    'eu quero queria pode ser so ok sim o a os as e de do da meu meus vale vales',
    'alimentacao mercado supermercado va refeicao restaurante vr transporte vt onibus ticket',
    'dois 2 ambos tres 3 todos',
  ]
    .join(' ')
    .split(' '),
);
// Sem "mercado", que está a uma letra de "marcado"
const CORRECTABLE_CHOICES = ['alimentacao', 'supermercado', 'refeicao', 'restaurante', 'transporte', 'onibus'];

/**
 * Resposta curta à pergunta "qual vale você quer consultar?": "o de alimentação", "vt", "os dois". Só "vale" ou "meu vale"
 * pede para perguntar de novo. Só pode ser usada na mensagem seguinte à pergunta. Recebe o texto normalizado
 */
export function findAllowanceChoice(text: string): BenefitQuestion | undefined {
  const choice = toKnownText(text, CHOICE_VOCABULARY, CORRECTABLE_CHOICES);
  if (choice === undefined) return undefined;
  const named = namedAllowances(choice);
  if (named.length > 0) return named;
  // "2" sozinho pode ser a segunda opção: o número só vale com "os"
  if (/\b(todos|tres|os 3)\b/.test(choice)) return ALL_ALLOWANCES;
  if (/\b(dois|os 2|ambos)\b/.test(choice)) return ['food', 'meal'];
  return /\bvales?\b/.test(choice) ? 'which-allowance' : undefined;
}
