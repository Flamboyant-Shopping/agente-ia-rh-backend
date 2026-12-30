import { isPendingEmployee, type Employee } from '../domain/types.js';
import { maskPersonalData } from './mask.js';
import { withoutOwnName } from './own-name.js';
import { hasVerificationData, mayBeVerification } from './verification-data.js';

// Texto que pode ir para o banco

/** Fica no lugar da mensagem com dados de confirmação. Só na tabela de mensagens e nos alertas: nunca vai para o estado nem para a memória */
export const NOT_STORED_TEXT = '[MENSAGEM NÃO GRAVADA]';

/** Tira o que o PostgreSQL recusa (caractere nulo e metades soltas de emoji): uma mensagem assim travaria as gravações */
export function cleanText(text: string): string {
  return text.replaceAll('\u0000', '').replace(/\p{Surrogate}/gu, '\uFFFD');
}

/** Texto do bot, sem o nome que veio do RM */
export const toStorableReply = (text: string, employee: Employee): string => cleanText(withoutOwnName(text, employee));

const toMasked = (text: string, employee: Employee) => toStorableReply(maskPersonalData(text), employee);

/** Texto mascarado; undefined quando traz dados de confirmação e não pode ser gravado */
export function toStorableText(text: string, employee: Employee): string | undefined {
  // Sem saber os dados da pessoa, não dá para procurá-los no texto: vale a regra mais rígida
  if (isPendingEmployee(employee)) return toStorablePendingQuestion(text, employee);
  return hasVerificationData(text, employee) ? undefined : toMasked(text, employee);
}

/** O mesmo, para as dúvidas escritas antes da confirmação, com a regra mais rígida */
export function toStorablePendingQuestion(text: string, employee: Employee): string | undefined {
  return mayBeVerification(text, employee) ? undefined : toMasked(text, employee);
}
