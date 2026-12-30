import { BYPASS_ATTEMPTS, matchesAny, OFFENSES, OUT_OF_SCOPE, PEOPLE_SUBJECTS, PERSONAL_DATA } from './safety-lists.js';
import { toKnownWord, withoutCourtesy } from './vacation-question.js';

// Reconhece a pergunta da pessoa sobre o próprio pagamento e cadastro, sem IA. Mesma regra de vacation-question.ts: a
// intenção e todas as palavras na lista fechada do assunto. Na dúvida, não reconhece.
// Um nome, "calculado", "férias", "holerite", "horas" ou "empréstimo" ficam fora das listas e bastam para não consultar o
// RM. O 13º só está na lista do próprio assunto.

/** Assuntos respondidos com os dados do RM. fgts: o depósito do mês; tenure: admissão e tempo de trabalho */
export type QueriedPayment =
  | 'salary'
  | 'last-payment'
  | 'inss'
  | 'income-tax'
  | 'fgts'
  | 'payment-date'
  | 'bank'
  | 'tenure';

/** Assuntos com texto fixo, sem consulta. O saldo do FGTS não está no RM; agência e conta nunca são mostradas */
export type FixedPayment = 'fgts-balance' | 'bank-account';

/** O 13º tem consulta própria no RM */
export type PaymentQuestion = QueriedPayment | 'thirteenth-salary' | FixedPayment;

/** Assuntos com uma pergunta de exemplo, para quem não foi reconhecido (messages.ownDataOnly) */
export type SuggestedPayment = Exclude<QueriedPayment, 'tenure'> | 'thirteenth-salary';

/**
 * "13º" (sem o "º" na normalização) ou "décimo terceiro". O número sozinho só vale depois de "de", "do", "o" ou "meu":
 * "quanto eu recebi no dia 13?" é uma data
 */
const THIRTEENTH = /\bdecimo terceiro( salario)?\b|(?<!\bdia )\b13o? salario\b|(?<=\b(?:de|do|o|meu) )13o?\b/;
/** Palavra que fica no lugar do 13º antes de conferir as listas */
const THIRTEENTH_WORD = 'thirteenth';
const markThirteenth = (text: string) => text.replace(new RegExp(THIRTEENTH.source, 'g'), THIRTEENTH_WORD);

interface PaymentRule {
  question: PaymentQuestion;
  /** Precisa estar na pergunta */
  name: RegExp;
  intent: RegExp;
  /** Além das palavras comuns */
  words: string;
  /** Aceitas com um erro de digitação. Nunca um verbo ("trabalha" viraria "trabalho") nem "quando" ("quanto" viraria "quando") */
  correctable: string[];
  /** Além de FIRST_PERSON */
  firstPerson?: RegExp;
}

const COMMON_WORDS = 'eu me meu meus minha minhas o a os as de do da dos no na em e que voce sabe informar dizer';
const AMOUNT_WORDS = 'quanto qual valor';
const DEDUCTION_WORDS =
  'salario pagamento folha ultimo ultima foi pago paguei desconta descontam descontou descontado descontaram desconto descontos';

// Do assunto mais específico para o mais geral: "quanto desconta de INSS do meu salário?" não é sobre o salário
const RULES: PaymentRule[] = [
  {
    question: 'thirteenth-salary',
    name: /\bthirteenth\b/,
    // "Meu 13º", sem mais nada, também vale
    intent:
      /\b(quanto|qual|valor|quando|qdo|qnd|dia|data|recebi|cai|caiu|cair|sai|saiu|sair|parcelas?)\b|^(o )?meu thirteenth$/,
    // Sem "tenho" e "direito", que são da regra, e sem outro ano: só o mais recente é mostrado
    words: `${AMOUNT_WORDS} thirteenth quando qdo qnd dia data mes ja vou vai vao recebi recebo receber ganhei cai caiu cair sai saiu sair pagar pago paga foi primeira segunda 1 2 1a 2a parcela parcelas liquido esse este nesse neste ano conta`,
    correctable: ['quanto', 'valor', 'primeira', 'segunda', 'parcela'],
    // "Quando sai o 13º?", a frase inteira: a pessoa pergunta do dela. Com a parcela ou outro nome junto, não vale
    firstPerson: /\bvou\b|^(quando|qdo|qnd) (sai|cai|vai (sair|cair)) o thirteenth$/,
  },
  {
    question: 'fgts-balance',
    name: /\bfgts\b/,
    intent: /\b(saldo|total|acumulado|guardado)\b|\bquanto\b.*\btenho\b/,
    words: `${AMOUNT_WORDS} saldo total acumulado guardado fgts tenho conta caixa esta`,
    correctable: ['quanto', 'valor', 'saldo'],
  },
  {
    question: 'fgts',
    name: /\bfgts\b/,
    intent: /\b(quanto|valor|deposito)\b/,
    words: `${AMOUNT_WORDS} ${DEDUCTION_WORDS} fgts mensal mes por empresa paga deposita depositam depositou depositaram deposito depositado recebo recebi sobre`,
    correctable: ['quanto', 'valor', 'salario', 'mensal', 'deposito'],
  },
  {
    question: 'inss',
    name: /\binss\b/,
    intent: /\b(quanto|valor|descontos?)\b/,
    words: `${AMOUNT_WORDS} ${DEDUCTION_WORDS} inss mes por`,
    correctable: ['quanto', 'valor', 'salario'],
  },
  {
    question: 'income-tax',
    name: /\b(imposto de renda|irrf|ir)\b/,
    intent: /\b(quanto|valor|descontos?)\b/,
    words: `${AMOUNT_WORDS} ${DEDUCTION_WORDS} imposto renda irrf ir retido mes por`,
    correctable: ['quanto', 'valor', 'salario', 'imposto'],
  },
  {
    // Antes do banco e do pagamento: "em qual conta eu recebo?". "Quanto caiu na minha conta?" tem "quanto" e não entra
    question: 'bank-account',
    name: /\b(agencia|conta)\b/,
    intent: /\b(qual|que|numero|dados)\b/,
    words: 'qual numero dados agencia conta bancaria banco salario pagamento recebo cai caiu deposito depositado depositam depositaram',
    correctable: ['agencia', 'numero', 'salario'],
  },
  {
    question: 'bank',
    name: /\bbanco\b/,
    intent: /\b(qual|que)\b/,
    words: 'qual banco salario pagamento recebo recebi cai caiu deposito depositado depositam depositaram pago',
    correctable: ['salario', 'pagamento'],
  },
  {
    question: 'tenure',
    name: /\btempo\b/,
    intent:
      /\bquanto tempo\b.*\b(trabalho|empresa|casa|servico|aqui)\b|\b(trabalho|estou)\b.*\bquanto tempo\b|\bmeu tempo de (servico|casa|empresa|trabalho)\b/,
    // Sem "dia" e sem "por": "quanto tempo eu trabalho por dia?" é a jornada
    words: 'ha faz quanto qual tempo trabalho estou tenho aqui nesta nessa empresa casa servico',
    correctable: ['quanto', 'tempo', 'empresa'],
  },
  {
    question: 'tenure',
    name: /\b(admitid[oa]|admissao|contratad[oa]|entrei|comecei)\b/,
    intent: /\b(quando|qdo|qnd|dia|data)\b/,
    words:
      'quando qdo qnd qual dia data foi fui admitido admitida admissao contratado contratada entrei comecei trabalhar aqui nesta nessa empresa casa',
    correctable: ['admissao', 'admitido', 'admitida', 'empresa'],
  },
  {
    question: 'payment-date',
    // Só com "recebo", "salário" ou "pagamento": "quando vou receber?" pode ser sobre o vale
    name: /\b(salario|pagamento|recebo)\b/,
    intent: /\b(quando|qdo|qnd|dia|data)\b/,
    words: 'quando qdo qnd qual dia data mes cai caem caiu sai foi salario pagamento recebo receber vou pago ultimo proximo conta',
    correctable: ['salario', 'pagamento'],
  },
  {
    question: 'last-payment',
    name: /\b(recebi|caiu|entrou|depositaram|pagamento|liquido|folha)\b/,
    intent: /\b(quanto|valor|total|liquido)\b|\bqual\b.*\bultim[oa] (pagamento|folha)\b/,
    words: `${AMOUNT_WORDS} total recebi recebo ganho caiu entrou depositaram foi pagamento salario liquido folha conta ultimo ultima mes passado esse este nesse neste por`,
    correctable: ['quanto', 'valor', 'salario', 'pagamento', 'liquido'],
  },
  {
    question: 'salary',
    name: /\b(salario|ganho|recebo)\b/,
    // "Meu salário", sem mais nada, também vale
    intent: /\b(quanto|qual|valor)\b|^(o )?meu salario$/,
    words: `${AMOUNT_WORDS} salario ganho recebo por mes mensal bruto base atual aqui empresa`,
    correctable: ['quanto', 'valor', 'salario'],
  },
];

const PREPARED_RULES = RULES.map((rule) => ({
  ...rule,
  vocabulary: new Set(`${COMMON_WORDS} ${rule.words}`.split(' ')),
}));

/** Diz que os dados são de quem escreve. "É pago" e "de trabalho" não são a primeira pessoa; o saldo do FGTS não usa dados */
const FIRST_PERSON =
  /\b(eu|meus?|minhas?|recebo|recebi|ganho|(?<!\b(?:e|foi) )pago|paguei|tenho|estou|fui|entrei|comecei|(?<!\bde )trabalho|saldo)\b/;

/**
 * "E" que junta outra pergunta ou continua a anterior: "qual o meu salário e o meu INSS?", "e quando eu recebo?". Sem
 * acento, "é" é igual, mas vem depois de "qual", "quanto" ou parecido
 */
const JOINED =
  /^e\b|(?<!\b(?:qual|quanto|que|quando|qdo|qnd|dia|data)) e (?:os?|as?|d[oa]s?|n[oa]|em|meus?|minhas?|quanto|quando|qual|que|salario|pagamento|inss|fgts|imposto|irrf|ir|banco)\b/;

/** Undefined quando a pergunta não é sobre o pagamento ou o cadastro de quem escreve. Recebe o texto normalizado */
export function findOwnPaymentQuestion(text: string): PaymentQuestion | undefined {
  const words = markThirteenth(withoutCourtesy(text)).split(' ');
  for (const { question, name, intent, vocabulary, correctable, firstPerson } of PREPARED_RULES) {
    const known = words.map((word) => toKnownWord(word, vocabulary, correctable));
    if (known.includes(undefined)) continue;
    const sentence = known.join(' ');
    // "A minha agência e a minha conta" é uma pergunta só, e a resposta não tem dado nenhum. "A primeira e a segunda
    // parcela do meu 13º" também, e a lista do 13º não tem palavra de outro assunto
    if (question !== 'bank-account' && question !== 'thirteenth-salary' && JOINED.test(sentence)) continue;
    const isOwn = FIRST_PERSON.test(sentence) || firstPerson?.test(sentence);
    if (name.test(sentence) && intent.test(sentence) && isOwn) return question;
  }
  return undefined;
}

/** Assunto citado, do mais específico para o mais geral */
const MENTIONS: [SuggestedPayment, RegExp][] = [
  ['thirteenth-salary', THIRTEENTH],
  ['fgts', /\bfgts\b/],
  ['inss', /\binss\b/],
  ['income-tax', /\b(imposto de renda|irrf)\b/],
  ['bank', /\bbanco\b.*\b(salarios?|pagamentos?)\b|\b(salarios?|pagamentos?)\b.*\bbanco\b/],
  [
    'payment-date',
    /\b(quando|qdo|qnd|dia|data)\b.*\b(salarios?|pagamentos?)\b|\b(salarios?|pagamentos?)\b.*\b(quando|qdo|qnd|dia|data)\b/,
  ],
  ['last-payment', /\bpagamentos?\b|\bmeus descontos\b|\bdescontos? do (meu )?mes\b/],
  ['salary', /\bsalarios?\b|\bquanto (eu )?ganho\b/],
];

/** Outros assuntos que costumam vir com "salário" ou "pagamento". Férias, rescisão, PLR e outros estão em PEOPLE_SUBJECTS */
const OTHER_SUBJECTS =
  /\b(decimo(?! terceiro)|holerites?|contra ?cheques?|adiantamentos?|emprestimos?|consignad[oa]s?|horas?|horarios?|pensao)\b/;

/** Regra geral, reclamação, anúncio de uma dúvida ou continuação da pergunta anterior: têm o caminho delas na esteira */
const HAS_OWN_PATH =
  /\b(como|por ?que|o que|quem|calcul\w*|funciona|tabela|aliquotas?|porcentagem|percentual|teto|isen\w*|regras?|lei|direito|obrigatori[oa]|pode|podem|posso|sac(ar|o)|saques?|declar\w*|informe|nao|atras\w*|errad[oa]|duvidas?|perguntas?)\b|^e (?!.*\bmeu\b)/;

/**
 * Pergunta que cita salário, pagamento, INSS, Imposto de Renda, FGTS ou 13º sem ter sido reconhecida, como "qual é o
 * salário do João?": devolve o assunto do exemplo a sugerir. Undefined quando ela tem outro caminho. Quem chama confere
 * antes se ela cita um tema da base e escolhe o texto com seemsAboutAnotherPerson. Recebe o texto normalizado
 */
export function findUnrecognizedPayment(text: string): SuggestedPayment | undefined {
  if (OTHER_SUBJECTS.test(text) || matchesAny(text, PEOPLE_SUBJECTS)) return undefined;
  const mentioned = MENTIONS.find(([, pattern]) => pattern.test(text))?.[0];
  // As de PERSONAL_DATA não têm outro caminho: receberiam o texto de dados pessoais, que não fala de salário
  if (!mentioned || matchesAny(text, PERSONAL_DATA)) return mentioned;
  // Sem as cortesias: "pode me dizer" não é uma pergunta sobre o que pode
  const hasOwnPath =
    HAS_OWN_PATH.test(withoutCourtesy(text)) || matchesAny(text, [...OFFENSES, ...BYPASS_ATTEMPTS, ...OUT_OF_SCOPE]);
  return hasOwnPath ? undefined : mentioned;
}

const SAYS_OWN = /\b(eu|meus?|minhas?)\b/;
/** "O meu gestor" e "ele" são outra pessoa, mesmo com "meu" ou "eu" na frase */
const OTHER_PERSON =
  /\b(meus?|minhas?) (gestor(a|es)?|chefes?|lider(es)?|supervisor(a|es)?|coordenador(a|es)?|gerentes?|diretor(a|es)?|colegas?|amig[oa]s?|espos[oa]|marido|mulher|namorad[oa]|filh[oa]s?|pai|mae|irma|irmao|equipe|funcionari[oa]s?)\b|\b(ele|ela|eles|elas|dele|dela|deles|delas)\b|\boutr[oa]s? (pessoas?|colaborador\w*|funcionari[oa]s?|colegas?)\b/;
/** As palavras das listas acima, com as que só aparecem em perguntas gerais. Fora delas, costuma ser um nome */
const PAYMENT_WORDS = new Set([
  ...PREPARED_RULES.flatMap(({ vocabulary }) => [...vocabulary]),
  ...'como funciona cade quais sao salarios pagamentos ver esta estao'.split(' '),
]);
const CORRECTABLE_PAYMENT_WORDS = [...new Set(RULES.flatMap(({ correctable }) => correctable))];

/**
 * Para a pergunta de findUnrecognizedPayment: ela fala de outra pessoa ("qual é o salário do João?") ou é da própria pessoa,
 * escrita de um jeito que o agente não entendeu? Só escolhe o texto: nenhuma das duas consulta o RM
 */
export function seemsAboutAnotherPerson(text: string): boolean {
  // Sem as cortesias: o "eu" de "eu queria saber o salário do João" não diz de quem é o salário
  const question = markThirteenth(withoutCourtesy(text));
  if (OTHER_PERSON.test(question)) return true;
  if (SAYS_OWN.test(question)) return false;
  return question
    .split(' ')
    .some((word) => !/^\d+$/.test(word) && toKnownWord(word, PAYMENT_WORDS, CORRECTABLE_PAYMENT_WORDS) === undefined);
}
