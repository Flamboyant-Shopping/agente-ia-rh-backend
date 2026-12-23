import type { Employee } from '../domain/types.js';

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

/** Regra mais rígida, para o que foi escrito enquanto o bot esperava a confirmação: na dúvida, não grava */
export function mayBeVerification(text: string, employee: Employee): boolean {
  const simple = simplify(text);
  return (
    hasVerificationData(text, employee) ||
    LOOKS_LIKE_VERIFICATION.test(simple) ||
    DAY_AND_MONTH_NAME.test(simple) ||
    MENTIONS_CPF.test(simple)
  );
}
