import type { Employee } from '../domain/types.js';

// O nome que veio do RM não fica gravado. No histórico, na memória da conversa e no banco, uma marca fica no lugar dele, e
// o primeiro nome só volta na hora de usar o texto. Os perfis da lista fictícia não mudam.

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
export function withoutOwnName(text: string, employee: Employee): string {
  if (!employee.cadastrado || !employee.isFromRm) return text;
  const [first, ...surnames] = employee.nome.trim().split(/\s+/).map(toPattern);
  const end = String.raw`(?![\p{L}\d])`;
  const following = surnames.length > 0 ? String.raw`(?:\s+(?:${surnames.join('|')})${end})*` : '';
  return text.normalize('NFC').replace(new RegExp(String.raw`(?<![\p{L}\d])${first}${end}${following}`, 'giu'), NAME_MARK);
}

/** O texto com o primeiro nome de volta, para a esteira e o Claude */
export function withOwnName(text: string, employee: Employee): string {
  return employee.cadastrado && employee.isFromRm ? text.replaceAll(NAME_MARK, employee.primeiroNome) : text;
}
