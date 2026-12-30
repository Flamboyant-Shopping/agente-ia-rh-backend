import { isPendingEmployee, type Employee, type RegisteredEmployee } from '../domain/types.js';

// Reconhece os dados da confirmação de identidade (data de nascimento e dígitos do CPF) no texto do colaborador

// Aceita "12/03/1990, 123", "12/03/1990 123", "12-03-1990 123" e "12031990 123"
export const VERIFICATION_FORMAT = /(\d{2})[/.-]?(\d{2})[/.-]?(\d{4})\D+(\d{3})/;

// Parece uma tentativa de confirmação: algo como uma data ou uma sequência de 3 dígitos
export const LOOKS_LIKE_VERIFICATION = /\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}|\d{8}|(^|\D)\d{3}(\D|$)/;

const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** "nasci em...", "minha data de nascimento é..." */
const MENTIONS_BIRTH = /\b(nasci|data de nascimento)\b/;
const MENTIONS_CPF = /\bcpf\b/;
const DAY_AND_MONTH_NAME = new RegExp(`\\d\\s*(de\\s*)?(${MONTHS.map((month) => month.slice(0, 3)).join('|')})`);

/** Minúsculas e sem acentos, com a pontuação (as datas dependem dela) */
const simplify = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** O texto traz os dados desta pessoa, em algum formato comum? */
function hasOwnData(text: string, employee: Employee): boolean {
  if (!employee.cadastrado) return false;
  const { nascimento, digitosCpf } = employee.confirmacao;
  const [day, month, year] = nascimento.split('/');
  const separator = String.raw`(?:\s*(?:[/.-]|de)\s*|\s+)`;
  const monthName = `${MONTHS[Number(month) - 1].slice(0, 3)}[a-z]*`;
  const patterns = [
    // 12/03/1990, 12-3-90, 12031990, 12 de março de 1990
    `(?<!\\d)0?${Number(day)}${separator}?(?:0?${Number(month)}|${monthName})${separator}?(?:${year}|${year.slice(-2)})(?!\\d)`,
    // 12 de março
    `(?<!\\d)0?${Number(day)}${separator}?${monthName}`,
    // Os 3 dígitos sozinhos ou no começo do CPF completo
    `(?<!\\d)${digitosCpf}(?:\\d{8})?(?!\\d)`,
  ];
  return patterns.some((pattern) => new RegExp(pattern).test(text));
}

/** O texto traz dados de confirmação: não pode ser gravado, nem mascarado */
export function hasVerificationData(text: string, employee: Employee): boolean {
  const simple = simplify(text);
  return VERIFICATION_FORMAT.test(simple) || MENTIONS_BIRTH.test(simple) || hasOwnData(simple, employee);
}

// Retirada dos dados do texto que segue para a esteira. Aqui o texto mantém os acentos, por isso as variações.

/** Marca o lugar de cada dado retirado (caractere de uso privado, que ninguém digita) */
const REMOVED = '\uE000';
const SEPARATOR = String.raw`(?:\s*(?:[/.-]|de)\s*|\s+)`;

/** Data e 3 dígitos em seguida, mesmo que não sejam os certos: é uma confirmação digitada com erro */
const VERIFICATION_PAIR = new RegExp(
  String.raw`(?<!\d)(?:0[1-9]|[12]\d|3[01])[/.-]?(?:0[1-9]|1[0-2])[/.-]?\d{4}[\s,;.:-]+\d{3}(?!\d|[,.]\d|\s*(?:reais|dias|horas))`,
  'gu',
);

/** Palavras que só apresentam o dado: "meus dados são", "nasci em", "os 3 primeiros dígitos do meu CPF são" */
const LABEL = [
  String.raw`(?:3|tr[êe]s)\s+(?:primeiros\s+)?(?:d[íi]gitos|n[úu]meros)`,
  String.raw`fa[çc]o\s+anos`,
  'os?|as?|e|eu|meus?|minhas?|d[eoa]s?|n[oa]|em|dia|com|que|é|eh|s[ãa]o|foi|est[áa]|est[ãa]o',
  'nasci|nascid[oa]|nascimento|data|anivers[áa]rio|dados|cpf|d[íi]gitos?|n[úu]meros?|primeir[oa]s?|come[çc]am?',
  'confirma[çc][ãa]o|identifica[çc][ãa]o|seguem?|aqui',
].join('|');
/** Palavras que podem sobrar numa mensagem só com os dados */
const FILLER = String.raw`bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|por\s+favor|de\s+novo|oi+|ol[áa]|opa|ok|certo|sim|isso|mesmo|obrigad[oa]|novamente|confirm\p{L}*`;

const LABELS_BEFORE_DATA = new RegExp(String.raw`(?<![\p{L}\d])(?:(?:${LABEL})[\s:=-]+)+(?=${REMOVED})`, 'giu');
const WORDS_WITHOUT_QUESTION = new RegExp(String.raw`(?<![\p{L}\d])(?:${FILLER}|${LABEL})(?![\p{L}\d])`, 'giu');
const REMOVED_AND_PUNCTUATION = new RegExp(String.raw`[\s,;:=-]*(?:${REMOVED}[\s,;:.=-]*)+`, 'gu');

/** Formatos dos dados desta pessoa, dos mais completos para os menores */
function ownDataPatterns({ confirmacao }: RegisteredEmployee, mentionsCpf: boolean): RegExp[] {
  const { nascimento, digitosCpf } = confirmacao;
  const [dayText, monthText, year] = nascimento.split('/');
  const day = `0?${Number(dayText)}`;
  const month = `0?${Number(monthText)}`;
  const monthName = String.raw`${MONTHS[Number(monthText) - 1].slice(0, 3)}\p{L}*`;
  return [
    // 12/03/1990, 12-3-90, 12031990, 12 de março de 1990, com ou sem os dígitos do CPF colados
    String.raw`(?<!\d)${day}${SEPARATOR}?(?:${month}|${monthName})${SEPARATOR}?(?:${year}|${year.slice(-2)})(?:${digitosCpf}(?:\d{8})?)?(?!\d)`,
    // 1990-03-12
    String.raw`(?<!\d)${year}${SEPARATOR}?${month}${SEPARATOR}?${day}(?!\d)`,
    // 12 de março, com qualquer ano
    String.raw`(?<!\d)${day}${SEPARATOR}?${monthName}(?:${SEPARATOR}?(?:19|20)\d{2}(?!\d))?`,
    // 12/03, sem outro ano depois
    String.raw`(?<![\d/.-])${day}(?:\s*/\s*|[.-])${month}(?![/.-]?\d)`,
    // "nasci em 1990"
    String.raw`(?<=nasci\p{L}*[^.!?\n]{0,20})(?<!\d)${year}(?!\d)`,
    // CPF completo, com ou sem pontuação
    String.raw`(?<!\d)(?<!\d[.,])${digitosCpf}[.\s]?\d{3}[.\s]?\d{3}[\s-]?\d{2}(?!\d)`,
    // Os 3 dígitos, com o resto do número. Dentro de um valor maior ("1.123,00") não são os dígitos do CPF
    String.raw`(?:R\$\s*)?(?<!\d)(?<!\d[.,])${digitosCpf}${mentionsCpf ? String.raw`\d{0,8}` : ''}(?:[.,]\d+)*(?!\d)`,
    // 1 2 3, 1-2-3
    String.raw`(?<!\d)${digitosCpf.split('').join(String.raw`[\s.-]`)}(?![\s.-]?\d)`,
  ].map((pattern) => new RegExp(pattern, 'giu'));
}

export interface TextWithoutVerificationData {
  /** Vazio quando a mensagem só tinha os dados */
  text: string;
  onlyData: boolean;
}

/**
 * Retira do texto a data de nascimento e os dígitos do CPF da pessoa, com as palavras que os apresentam.
 * É esta versão que vai para a busca, a memória, o histórico e o Claude. Sem dados, o texto volta como estava.
 * Antes da confirmação pelo RM, os dados da pessoa não são conhecidos: sai só a data seguida dos 3 dígitos.
 */
export function withoutVerificationData(text: string, employee: Employee): TextWithoutVerificationData {
  if (!employee.cadastrado && !isPendingEmployee(employee)) return { text, onlyData: false };
  // Uma letra por caractere acentuado, como nos padrões
  const composed = text.normalize('NFC').replaceAll(REMOVED, ' ');
  const ownPatterns = employee.cadastrado ? ownDataPatterns(employee, MENTIONS_CPF.test(simplify(text))) : [];
  const patterns = [VERIFICATION_PAIR, ...ownPatterns];
  const marked = patterns.reduce((current, pattern) => current.replace(pattern, REMOVED), composed);
  if (!marked.includes(REMOVED)) return { text, onlyData: false };

  const rest = marked
    .replace(LABELS_BEFORE_DATA, '')
    .replace(REMOVED_AND_PUNCTUATION, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/^[\s,;:.!?)-]+/, '')
    .trim();
  const onlyData = !/[\p{L}\d]/u.test(rest.replace(WORDS_WITHOUT_QUESTION, ''));
  return { text: onlyData ? '' : rest, onlyData };
}

/** A data completa seguida dos 3 dígitos, certos ou não, em qualquer lugar do texto */
export const hasVerificationPair = (text: string): boolean => new RegExp(VERIFICATION_PAIR.source, 'u').test(text.normalize('NFC'));

/**
 * O texto parece uma confirmação e não diz mais nada: "14/02/1992, 381", "minha data é 14 de fevereiro de 1992, cpf 381".
 * "Entrei em 10/12, quanto recebo?" não é. Vale também para os dados de outra pessoa
 */
export function isVerificationReply(text: string): boolean {
  const simple = simplify(text);
  if (!LOOKS_LIKE_VERIFICATION.test(simple)) return false;
  const monthNames = new RegExp(String.raw`\b(?:${MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join('|')})\b`, 'g');
  const words = simple.replace(/\d+/g, ' ').replace(monthNames, ' ').replace(WORDS_WITHOUT_QUESTION, '');
  return !/\p{L}/u.test(words);
}

/** Três algarismos seguidos ou separados ("1 2 3", "14 02 92") ou uma data curta ("1/2") */
const ANY_DATA_LIKE_NUMBER = /\d[\s/.,-]*\d[\s/.,-]*\d|\d\s*[/.-]\s*\d/;

/**
 * Regra mais rígida, para o que foi escrito enquanto o bot esperava a confirmação: na dúvida, não grava. Sem os dados da
 * pessoa para comparar (identificação pelo RM), qualquer número parecido com eles basta
 */
export function mayBeVerification(text: string, employee: Employee): boolean {
  const simple = simplify(text);
  return (
    hasVerificationData(text, employee) ||
    (isPendingEmployee(employee) && ANY_DATA_LIKE_NUMBER.test(simple)) ||
    LOOKS_LIKE_VERIFICATION.test(simple) ||
    DAY_AND_MONTH_NAME.test(simple) ||
    MENTIONS_CPF.test(simple)
  );
}
