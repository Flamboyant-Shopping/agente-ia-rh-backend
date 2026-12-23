import type { Employee } from '../domain/types.js';
import { maskPersonalData } from './mask.js';
import { hasVerificationData, mayBeVerification } from './verification-data.js';

// Texto que pode ir para o banco

/** Fica no lugar da mensagem com dados de confirmação. Só na tabela de mensagens e nos alertas: nunca vai para o estado nem para a memória */
export const NOT_STORED_TEXT = '[MENSAGEM NÃO GRAVADA]';

/** Tira o que o PostgreSQL recusa (caractere nulo e metades soltas de emoji): uma mensagem assim travaria as gravações */
export function cleanText(text: string): string {
  return text.replaceAll('\u0000', '').replace(/\p{Surrogate}/gu, '\uFFFD');
}

/** Texto mascarado; undefined quando traz dados de confirmação e não pode ser gravado */
export function toStorableText(text: string, employee: Employee): string | undefined {
  return hasVerificationData(text, employee) ? undefined : cleanText(maskPersonalData(text));
}

/** O mesmo, para as dúvidas escritas antes da confirmação, com a regra mais rígida */
export function toStorablePendingQuestion(text: string, employee: Employee): string | undefined {
  return mayBeVerification(text, employee) ? undefined : cleanText(maskPersonalData(text));
}
