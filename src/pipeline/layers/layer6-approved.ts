import { passesApproved } from '../search.js';
import type { Layer } from '../context.js';
import {
  FOLLOW_UP,
  isUncoveredSubject,
  isSpecificCase,
  isBenefitsList,
  isCompoundQuestion,
  mentionsTopic,
  PERSONAL_DATA_TOPIC,
} from '../conversation.js';
import { dependsOnMissingProfile } from '../incomplete-profile.js';
import { messages } from '../messages.js';

// Camada 6: respostas aprovadas, pela similaridade do buscador configurado (TF-IDF ou embeddings, ver rag/retriever.ts).
export const layer6Approved: Layer = async (context) => {
  const { employee, session, ranking, omitName, text, thresholds } = context;
  const { topicKeywords } = context.knowledge;
  if (!employee.cadastrado) return null;
  // Sem contrato ou nível definido, a regra certa pode ser outra: nem resposta pronta, nem Claude. Não é lacuna da base e não
  // conta para o transbordo
  if (dependsOnMissingProfile(context)) {
    return { replies: [messages.unknownRule(omitName ? undefined : employee.primeiroNome)], topic: PERSONAL_DATA_TOPIC };
  }
  // Lista de benefícios (resolvida sem busca) e assunto de Pessoas sem conteúdo na base: nunca resposta pronta
  if (isBenefitsList(text, topicKeywords) || isUncoveredSubject(text, topicKeywords)) return null;

  const best = (await ranking())[0];
  if (!best || !passesApproved(best, thresholds)) return null;

  // Trava: só há resposta pronta se a pergunta cita o tema do item ("vale", "plano", "ticket"... em topics.json).
  // Sem tema, a pergunta pode ser de outro assunto com palavras parecidas: a camada 7 decide com o Claude.
  if (!mentionsTopic(text, best.item.tema, topicKeywords)) {
    context.mainItem = best.item;
    return null;
  }

  const name = omitName ? undefined : employee.primeiroNome;
  if (best.item.sensivel) {
    session.state = 'com-atendente';
    session.consecutiveUncertain = 0;
    return {
      replies: [messages.sensitiveItem(name)],
      handoff: true,
      confidence: best.similarity,
      usedItems: [best.item],
    };
  }

  // Continuação ou caso concreto da pessoa: a camada 7 aplica a regra em vez da resposta pronta.
  // Mensagem que depende da conversa ("e quanto custa isso?") nunca recebe resposta pronta, mesmo com score alto.
  // Pergunta com mais de um tema ou que pede conta ("somado", "diferença") também vai para a camada 7,
  // e a de quem disse quando entrou, que tem resposta própria lá ("comecei antes da compra" não tem número).
  if (
    context.rankingWithContext ||
    context.admission ||
    isSpecificCase(text) ||
    FOLLOW_UP.test(text) ||
    isCompoundQuestion(text, topicKeywords)
  ) {
    context.mainItem = best.item;
    return null;
  }

  session.consecutiveUncertain = 0;
  const opening = name && messages.openings[session.history.length % messages.openings.length](name);
  return {
    replies: [opening ? `${opening} ${best.item.respostaAprovada}` : best.item.respostaAprovada],
    confidence: best.similarity,
    usedItems: [best.item],
  };
};
