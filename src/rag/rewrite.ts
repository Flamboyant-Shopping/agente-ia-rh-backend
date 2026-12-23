import { FOLLOW_UP } from '../pipeline/conversation.js';
import type { AnswerGenerator } from '../pipeline/generator.js';
import type { Turn } from '../pipeline/sessions.js';

// Reescrita da pergunta antes da busca: uma continuação ("como falei", "nesse caso", "e quanto custa isso?")
// vira uma pergunta completa e independente, montada pelo Claude a partir da memória da conversa.

// Pronomes que apontam para algo dito antes; só contam quando a mensagem não tem tema próprio
const PRONOUNS = /\b(isso|isto|disso|nisso|esse|essa|esses|essas|nesse|nessa|ele|ela|dele|dela|nele|nela|o mesmo|a mesma)\b/;

/** Continuação explícita, ou pronome numa mensagem cuja busca direta não achou tema (nada relevante para a camada 7) */
export function needsRewrite(text: string, hasOwnTopic: boolean): boolean {
  return FOLLOW_UP.test(text) || (PRONOUNS.test(text) && !hasOwnTopic);
}

export interface RewrittenQuestion {
  question: string;
  costUsd: number;
}

/** Pede a reescrita ao gerador (Claude); null sem chave, sem histórico ou quando a chamada falha */
export async function rewriteQuestion(
  generator: AnswerGenerator,
  message: string,
  history: Turn[],
  summary?: string,
): Promise<RewrittenQuestion | null> {
  if (!generator.rewrite || (history.length === 0 && !summary)) return null;
  const rewritten = await generator.rewrite(message, history, summary);
  if (!rewritten) return null;
  return { question: rewritten.text, costUsd: rewritten.costUsd };
}
