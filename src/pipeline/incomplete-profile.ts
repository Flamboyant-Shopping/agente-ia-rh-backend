import { uncertainItems } from '../domain/audience-filter.js';
import type { Context } from './context.js';
import { hasMeaning, isBenefitsList, isConversationFlow, isUncoveredSubject, mentionedTopics } from './conversation.js';

/**
 * Pessoa sem contrato ou nível definido (cargo fora da lista do RM ou vínculos diferentes): a pergunta pode depender de um
 * item que só vale para parte dos perfis possíveis? Regra simples de propósito, sem busca: na dúvida, recusa. Só segue a
 * esteira a pergunta que cita apenas temas em que todos os itens possíveis já valem para ela. Perfil completo nunca para aqui.
 */
export function dependsOnMissingProfile({ employee, message, text, knowledge }: Context): boolean {
  const { items, topicKeywords } = knowledge;
  const uncertainTopics = new Set(uncertainItems(employee, items).map(({ tema }) => tema));
  if (uncertainTopics.size === 0) return false;
  if (isBenefitsList(text, topicKeywords)) return true;
  if (isUncoveredSubject(text, topicKeywords)) return false;
  const topics = mentionedTopics(text, false, topicKeywords);
  if (topics.length > 0) return topics.some((topic) => uncertainTopics.has(topic));
  // Sem citar tema, a busca poderia achar o item de outro perfil. "Não entendi" e o convite para perguntar continuam
  return hasMeaning(message, text, topicKeywords) && !isConversationFlow(text);
}
