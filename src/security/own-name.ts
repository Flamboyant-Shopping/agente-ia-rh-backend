import type { Employee, RegisteredEmployee } from '../domain/types.js';

// O nome da própria pessoa, em dois lugares:
// - gravação: o nome que veio do RM não fica no histórico, na memória da conversa nem no banco. Os perfis da lista fictícia
//   não mudam (withoutOwnName e withOwnName);
// - Claude: o nome nunca vai para ele, em nenhum modo (withNameMark), e volta na resposta, no servidor (restoreOwnName).

export const NAME_MARK = '[NOME]';

/** A pessoa pode escrever o nome com ou sem acento, seja como for que ele esteja no RM */
const ACCENTED: Record<string, string> = {
  a: 'aàáâãä', c: 'cç', e: 'eèéêë', i: 'iìíîï', n: 'nñ', o: 'oòóôõö', u: 'uùúûü',
};

const toPattern = (word: string) =>
  [...word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()]
    .map((letter) => (ACCENTED[letter] ? `[${ACCENTED[letter]}]` : letter.replace(/[.*+?^${}()|[\]\\]/, '\\$&')))
    .join('');

/** Troca o primeiro nome, com os sobrenomes que vierem depois dele, pela marca */
export function withNameMark(text: string, { nome }: Pick<RegisteredEmployee, 'nome'>): string {
  const [first, ...surnames] = nome.trim().split(/\s+/).map(toPattern);
  if (!first) return text;
  const end = String.raw`(?![\p{L}\d])`;
  const following = surnames.length > 0 ? String.raw`(?:\s+(?:${surnames.join('|')})${end})*` : '';
  return text.normalize('NFC').replace(new RegExp(String.raw`(?<![\p{L}\d])${first}${end}${following}`, 'giu'), NAME_MARK);
}

/** O mesmo, só com o nome que veio do RM: para o que fica gravado */
export function withoutOwnName(text: string, employee: Employee): string {
  return employee.cadastrado && employee.isFromRm ? withNameMark(text, employee) : text;
}

/** O texto gravado com o primeiro nome de volta, para a esteira */
export function withOwnName(text: string, employee: Employee): string {
  return employee.cadastrado && employee.isFromRm ? text.replaceAll(NAME_MARK, employee.primeiroNome) : text;
}

// Volta do Claude. Ele pode copiar a marca com outra letra, outro sinal ou outra palavra junto

/** Lugar do que não foi reconhecido e vai sair, e da marca reconhecida (caracteres de uso privado, que ninguém digita) */
const REMOVED = '\uE000';
const RECOGNIZED = '\uE001';

/** Variações simples: viram o nome */
const KNOWN_MARKS: RegExp[] = [
  // [Nome], [ NOME ], [[NOME]], {nome}, <NOME>, **[NOME]**, [PRIMEIRO NOME]
  /[*_]*[[{<]+[ \t]*(?:primeiro[ \t]+)?nome[ \t]*[\]}>]+[*_]*/giu,
  // (NOME) e (Nome). "(nome)" pode ser uma palavra da resposta
  /\((?:NOME|Nome)\)/gu,
  // **NOME**, "NOME"
  /(?:[*_]+|["'“”‘’])NOME(?:[*_]+|["'“”‘’])/gu,
];
/** Marca com outra coisa dentro: "[NOME_1]", "[SEU NOME AQUI]". Não dá para saber o que o Claude quis dizer: sai */
const UNKNOWN_MARKS: RegExp[] = [
  /[*_]*[[{<]+[^\]}>\n]{0,30}(?<!\p{L})nome(?!\p{L})[^\]}>\n]{0,30}[\]}>]+[*_]*/giu,
  /(?<![\p{L}\d])NOME[_-]?\d+(?![\p{L}\d])/gu,
];
/** Sinal pela metade ou nenhum: "[NOME", "NOME]", "NOME". Só em maiúsculas sem sinal: "o nome do plano" é uma palavra */
const BROKEN_MARKS: RegExp[] = [
  /\[[ \t]*nome(?![\p{L}\d_])/giu,
  /(?<![\p{L}\d_])nome[ \t]*\]/giu,
  /(?<![\p{L}\d_])NOME(?![\p{L}\d_])/gu,
];

/** Tira o que não foi reconhecido, com a pontuação que só existia por causa dele: "Oi, [NOME_1]!" vira "Oi!" */
function withoutRemoved(text: string): string {
  if (!text.includes(REMOVED)) return text;
  return (
    text
      // Parênteses, aspas ou asteriscos que ficariam vazios
      .replace(new RegExp(String.raw`[("'“*_]+${REMOVED}[)"'”*_]+`, 'gu'), REMOVED)
      // No começo do texto, do parágrafo ou da frase: o que vem depois passa a ser o começo
      .replace(
        new RegExp(String.raw`(^|\n|[.!?][ \t]+)[ \t]*${REMOVED}[ \t]*[,;:.!?-]*[ \t]*(\p{L})?`, 'gu'),
        (_match: string, before: string, next?: string) => before + (next ?? '').toUpperCase(),
      )
      // Antes de uma pontuação ou no fim
      .replace(new RegExp(String.raw`[ \t]*,?[ \t]*${REMOVED}[ \t]*(?=[,.;:!?\n]|$)`, 'gu'), '')
      .replace(new RegExp(String.raw`[ \t]*${REMOVED}[ \t]*`, 'gu'), ' ')
      .trim()
  );
}

function replaceMarks(text: string, replacement: string): string {
  const replaceAll = (current: string, patterns: RegExp[], next: string) =>
    patterns.reduce((result, pattern) => result.replace(pattern, next), current);
  const known = replaceAll(text, KNOWN_MARKS, RECOGNIZED);
  const withoutUnknown = replaceAll(known, UNKNOWN_MARKS, REMOVED);
  return withoutRemoved(replaceAll(withoutUnknown, BROKEN_MARKS, RECOGNIZED).replaceAll(RECOGNIZED, () => replacement));
}

/**
 * O texto do Claude com o primeiro nome no lugar da marca. As variações simples são trocadas; as outras saem, sem sobra de
 * pontuação. Sem a marca, o texto não muda: o nome nunca é posto à força. Sem a pessoa, toda marca sai
 */
export const restoreOwnName = (text: string, employee?: Pick<RegisteredEmployee, 'primeiroNome'>): string =>
  replaceMarks(text, employee ? employee.primeiroNome : REMOVED);

/** O resumo da conversa, que fica guardado: a marca volta ao formato certo, sem o nome */
export const normalizeNameMark = (text: string): string => replaceMarks(text, NAME_MARK);
