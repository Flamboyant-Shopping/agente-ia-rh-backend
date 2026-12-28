import { maskPersonalData } from './mask.js';

// Aviso de dado pessoal nos textos da base. Só avisa: as respostas aprovadas têm telefones do RH, e quem decide é uma
// pessoa. Na dúvida, avisa, e nunca mostra o valor encontrado.

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** Datas que a máscara não pega: 1/2/1990, 1990-02-01 e "1º de fevereiro de 1990" */
const OTHER_DATES = [
  /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})(?!\d)/,
  /(?<!\d)(?:19|20)\d{2}-\d{2}-\d{2}(?!\d)/,
  /(?<!\d)\d{1,2}[º°]?\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+(?:de\s+)?\d{4}(?!\d)/i,
];

/** Tipos de dado pessoal que o texto parece ter; vazio quando não há nenhum */
export function findPersonalData(text: string): string[] {
  const masked = maskPersonalData(text);
  const wasMasked = (mark: string) => masked.includes(mark) && !text.includes(mark);
  // Telefone e CPF primeiro: um telefone com traços também parece data
  const withoutNumbers = masked.replaceAll('[TELEFONE]', '').replaceAll('[CPF]', '');
  const found: string[] = [];
  if (wasMasked('[CPF]')) found.push('CPF');
  if (wasMasked('[TELEFONE]')) found.push('telefone (ou CPF sem pontuação)');
  if (EMAIL.test(text)) found.push('e-mail');
  if (wasMasked('[DATA]') || OTHER_DATES.some((date) => date.test(withoutNumbers))) found.push('data (confira se é de nascimento)');
  return found;
}
