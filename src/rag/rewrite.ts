import type { RegisteredEmployee } from '../domain/types.js';
import type { TopicKeywords } from '../knowledge/topic-keywords.js';
import { isFollowUp } from '../pipeline/conversation.js';
import type { AnswerGenerator } from '../pipeline/generator.js';
import type { Turn } from '../pipeline/sessions.js';

// Reescrita da pergunta antes da busca: uma continuação ("como falei", "nesse caso", "e quanto custa isso?")
// vira uma pergunta completa e independente, montada pelo Claude a partir da memória da conversa.

/** Mesma regra da junção com a pergunta anterior: assunto novo nunca é reescrito com o que veio antes */
export function needsRewrite(message: string, hasOwnTopic: boolean, keywords: TopicKeywords): boolean {
  return isFollowUp(message, hasOwnTopic, keywords);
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
  employee?: RegisteredEmployee,
): Promise<RewrittenQuestion | null> {
  if (!generator.rewrite || (history.length === 0 && !summary)) return null;
  const rewritten = await generator.rewrite(message, history, summary, employee);
  if (!rewritten) return null;
  return { question: rewritten.text, costUsd: rewritten.costUsd };
}
