// Reconhece a pergunta da pessoa sobre as próprias férias, sem IA. Na dúvida, não reconhece: a mensagem segue a esteira.
// Duas condições: a intenção (saldo, dias, vencimento ou marcação) e todas as palavras na lista fechada abaixo. Um nome,
// "lei", "vale" ou "vender" ficam fora da lista e bastam para não consultar o RM.

/** Cumprimentos e cortesias, retirados antes: o "eu" de "eu queria saber" não diz de quem são as férias */
const COURTESY = new RegExp(
  [
    /\b(oi+|ola|opa|e ai|bom dia|boa tarde|boa noite|tudo (bem|bom)|por (favor|gentileza)|pfv?|(muito )?obrigad[oa]|obg|valeu)\b/,
    /\b(eu )?(queria|quero|gostaria( de)?|preciso( de)?) (saber|ver|consultar)( (se|sobre))?\b/,
    /\b((voce|vc) )?(pode|poderia|consegue) me (dizer|informar|falar)( (se|sobre))?\b/,
    /\bme (diz|diga|informa|informe|fala|fale)( (se|sobre))?\b/,
  ]
    .map((pattern) => pattern.source)
    .join('|'),
  'g',
);

/** Texto normalizado sem os cumprimentos e as cortesias, com espaços simples */
export const withoutCourtesy = (text: string) => text.replace(COURTESY, ' ').split(' ').filter(Boolean).join(' ');

const VOCABULARY = new Set(
  [
    'eu me meu meus minha minhas o a os as um de do da dos das e em no na nas ate que pra para se',
    'qual quais quando quanto quantos quantas ja ainda agora hoje atualmente momento',
    'dia dias ferias saldo periodo periodos aquisitivo direito tenho restam resta sobraram sobrou',
    'tirar gozar usar marcar agendar usei tirei acumulei acumulado acumulados acumulada acumuladas',
    'disponivel disponiveis pendente pendentes estao esta foi foram vao vai ser',
    'marcada marcadas marcado marcados agendada agendadas agendado agendados aprovada aprovadas',
    'vence vencem vencer vencimento vencida vencidas vencido vencidos',
  ]
    .join(' ')
    .split(' '),
);

/** Palavras aceitas com um erro de digitação: uma letra a mais, a menos, trocada ou fora de ordem */
const CORRECTABLE = ['ferias', 'quantos', 'quando', 'saldo', 'tenho', 'minhas', 'vencem', 'marcadas', 'acumulei'];
/**
 * A uma letra de uma palavra corrigida, aqui, em vacation-booking.ts ou em benefit-question.ts, mas com outro sentido:
 * sobrenomes, venda, "ele quer" e "quando" no lugar de "quanto". Só valem se estiverem na lista de quem chama
 */
const NOT_TYPOS = new Set(['farias', 'vendem', 'marcal', 'quer', 'quando', 'quantos']);
const ABBREVIATIONS: ReadonlyMap<string, string> = new Map([
  ['qto', 'quanto'],
  ['qnto', 'quanto'],
  ['qtos', 'quantos'],
  ['qts', 'quantos'],
  ['qnts', 'quantos'],
  ['qdo', 'quando'],
  ['qnd', 'quando'],
]);

/** Diferem em uma letra ou em duas vizinhas trocadas de lugar. Só para textos diferentes */
function isOneEditAway(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    a.slice(i) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

/** A palavra da lista, corrigida se preciso; undefined quando ela não está na lista */
export function toKnownWord(
  word: string,
  vocabulary: ReadonlySet<string>,
  correctable: readonly string[],
): string | undefined {
  if (vocabulary.has(word)) return word;
  if (NOT_TYPOS.has(word)) return undefined;
  return correctable.find((known) => known === ABBREVIATIONS.get(word) || isOneEditAway(word, known));
}

/** Diz que as férias são de quem escreve */
const FIRST_PERSON = /\b(eu|me|meus?|minhas?|tenho|acumulei|usei|tirei)\b/;

const INTENTS: RegExp[] = [
  /\bquant[oa]s?\b.*\bdias?\b|\bquantas ferias\b/,
  /\b(vence[mr]?|vencimento|vencid[oa]s?)\b/,
  /\btenho\b.*\b(tirar|gozar|usar|marcar|agendar|disponive(l|is)|pendentes?|acumulad[oa]s?)\b/,
  /\b(marcad|agendad|aprovad)[oa]s?\b/,
];

/** Quantos dias faltam para as férias começarem: a fonte não tem essa data */
const COUNTDOWN = /\b(para|pra)( as)? minhas ferias\b/;

/** Recebe o texto normalizado (normalize.ts) */
export function isOwnVacationQuestion(text: string): boolean {
  const words = withoutCourtesy(text)
    .split(' ')
    .map((word) => toKnownWord(word, VOCABULARY, CORRECTABLE));
  if (!words.includes('ferias') || words.includes(undefined)) return false;
  const question = words.join(' ');
  // "Saldo de férias", sem mais nada, já é tratado como dado da própria pessoa
  if (/\bsaldo\b/.test(question)) return true;
  return FIRST_PERSON.test(question) && !COUNTDOWN.test(question) && INTENTS.some((intent) => intent.test(question));
}
