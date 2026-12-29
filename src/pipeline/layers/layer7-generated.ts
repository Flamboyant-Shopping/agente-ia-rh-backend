import { itemsForEmployee } from '../../domain/audience-filter.js';
import type { KnowledgeItem, Employee } from '../../domain/types.js';
import type { KnowledgeBase } from '../../knowledge/knowledge-base.js';
import { withinMargin, passesGenerated, type RankedItem } from '../search.js';
import { ADMISSION_ITEM_ID } from '../admission-rule.js';
import type { Layer, Context } from '../context.js';
import {
  isUncoveredSubject,
  isConversationFlow,
  isBenefitsList,
  mentionedTopics,
  isFollowUp,
  isIncompleteRequest,
  removeLeadingGreeting,
  CONVERSATION_FLOW_TOPIC,
  PERSONAL_DATA_TOPIC,
  OUT_OF_SCOPE_TOPIC,
  INTERNAL_TOPICS,
} from '../conversation.js';
import { messages } from '../messages.js';
import { recordLlmUsage } from '../records.js';

/** Abaixo disso, a resposta gerada não é usada e a pergunta vai para a camada 8 */
export const MIN_CONFIDENCE = 0.5;
/** Abaixo disso (e acima da mínima), a resposta gerada leva a oferta de atendente */
export const HUMAN_AGENT_OFFER_CONFIDENCE = 0.7;

/** Itens da base que vão para o gerador; vazio quando nenhum é relevante */
async function pickCandidates(context: Context): Promise<RankedItem[]> {
  const { ranking, thresholds, mainItem, message, text, knowledge } = context;
  // Itens sensíveis nunca entram numa resposta gerada
  // Os 3 primeiros relevantes e os seguintes quase empatados com o 1º (MARGEM_TRECHOS, até MAX_TRECHOS)
  const candidates = (await ranking())
    .filter((result) => !result.item.sensivel && passesGenerated(result, thresholds))
    .filter((result, position, list) => withinMargin(position, result.similarity, list[0].similarity));
  if (mainItem) {
    // O item achado pela camada 6 vai na frente, para a resposta ser aplicada ao caso da pessoa
    const index = candidates.findIndex(({ item }) => item.id === mainItem.id);
    if (index > 0) candidates.unshift(...candidates.splice(index, 1));
  }
  if (candidates.length > 0) {
    return coverMentionedTopics(candidates, await ranking(), mentionedTopics(text, true, knowledge.topicKeywords));
  }

  // Continuação da resposta anterior: usa os itens do tema dela. Assunto novo, mesmo curto, não herda nada
  return isFollowUp(message, false, knowledge.topicKeywords) ? lastAnswerItems(context) : [];
}

/**
 * Itens da última resposta, conferidos de novo na base desta mensagem: valem o texto atual e o público atual.
 * Se algum saiu da base ou deixou de ser do perfil, a última resposta não é usada.
 */
function lastAnswerItems({ session, employee, knowledge }: Context): RankedItem[] {
  const { usedItemIds = [], confidence = 0 } = session.lastAnswer ?? {};
  const allowed = itemsForEmployee(employee, knowledge.items);
  const items = usedItemIds.flatMap((id) => allowed.find((item) => item.id === id) ?? []);
  if (items.length < usedItemIds.length) return [];
  return items.filter((item) => !item.sensivel).map((item) => ({ item, similarity: confidence }));
}

/**
 * Pergunta que cita 2 ou mais temas ("o vale e o plano"): o melhor item de cada tema citado vai na frente,
 * para a resposta cobrir todos. Só reordena itens do ranking, que já vem filtrado pelo perfil.
 */
function coverMentionedTopics(candidates: RankedItem[], ranking: RankedItem[], mentioned: string[]): RankedItem[] {
  if (mentioned.length < 2) return candidates;
  const front = mentioned.flatMap(
    (topic) => candidates.find(({ item }) => item.tema === topic) ?? ranking.find(({ item }) => item.tema === topic && !item.sensivel) ?? [],
  );
  const ids = new Set(front.map(({ item }) => item.id));
  return [...front, ...candidates.filter(({ item }) => !ids.has(item.id))];
}

/** Um item por tema liberado para o perfil: o de público mais específico (ex.: o plano do nível da pessoa) */
function oneItemPerTopic({ items, topics }: KnowledgeBase, employee: Employee): RankedItem[] {
  const specificity = (item: KnowledgeItem) => Object.values(item.publico).filter((values) => values?.length).length;
  const byTopic = new Map<string, KnowledgeItem>();
  for (const item of itemsForEmployee(employee, items)) {
    if (item.sensivel) continue;
    const current = byTopic.get(item.tema);
    if (!current || specificity(item) > specificity(current)) byTopic.set(item.tema, item);
  }
  const order = (topic: string) => topics.find(({ nome }) => nome === topic)?.ordem ?? Number.MAX_SAFE_INTEGER;
  return [...byTopic.values()]
    .sort((a, b) => order(a.tema) - order(b.tema))
    .map((item) => ({ item, similarity: 1 }));
}

/** Respostas fixas dos temas sem lacuna: o texto do Claude não é usado, porque não vem da base */
const fixedReplies = (canQueryOwnData = false): Record<string, (name?: string) => string> => ({
  [CONVERSATION_FLOW_TOPIC]: messages.inviteQuestion,
  [OUT_OF_SCOPE_TOPIC]: messages.outOfScope,
  [PERSONAL_DATA_TOPIC]: canQueryOwnData ? messages.personalDataNotCovered : messages.personalData,
});

// Camada 7: resposta gerada a partir dos itens mais próximos (Claude, ou roteirizada sem chave).
// Só gera com itens da base: sem item relevante, o gerador não é chamado.
export const layer7Generated: Layer = async (context) => {
  const { employee, session, message, text, generator, omitName, knowledge } = context;
  if (!employee.cadastrado) return null;
  const name = omitName ? undefined : employee.primeiroNome;

  // Camada 8, com "não entendi": a busca por embeddings poderia achar algum item parecido e chamar o gerador à toa
  if (isIncompleteRequest(text)) return null;

  // "Quais benefícios eu tenho?": sem busca, um trecho por tema liberado para o perfil
  const benefitsList = isBenefitsList(text, knowledge.topicKeywords);
  const candidates = benefitsList ? oneItemPerTopic(knowledge, employee) : await pickCandidates(context);

  // Quem disse quando entrou recebe, sem chamar o gerador, o texto fixo (até o dia da compra) ou a resposta aprovada do
  // item (depois dela), ver admission-rule.ts.
  // Antes da trava abaixo, porque "fui admitido no dia 10" sozinho conta como assunto sem conteúdo
  const admission = candidates.find(({ item }) => item.id === ADMISSION_ITEM_ID);
  if (context.admission && admission) {
    session.consecutiveUncertain = 0;
    const reply = context.admission === 'early' ? messages.earlyAdmission : admission.item.respostaAprovada;
    return { replies: [reply], confidence: admission.similarity, usedItems: [admission.item] };
  }

  // Assunto de Pessoas sem conteúdo na base (bônus, feriado...): camada 8, sem chamar o gerador
  if (isUncoveredSubject(text, knowledge.topicKeywords)) return null;

  if (candidates.length === 0) {
    // Mensagem que só anuncia uma nova dúvida: convite fixo, sem chamar o gerador
    if (isConversationFlow(text)) {
      return { replies: [messages.inviteQuestion(name)], confidence: 1, usedItems: [], topic: CONVERSATION_FLOW_TOPIC };
    }
    return null;
  }

  const { memory, rewrittenQuestion } = context;
  context.sentItems = candidates.map(({ item }) => item);
  const generated = await generator.generate(message, employee, candidates, await memory.turns(), {
    omitName,
    summary: memory.summary,
    rewrittenQuestion,
    benefitsList,
  });
  // O consumo conta mesmo quando a resposta é descartada
  context.llm = generated.llm;
  context.llmCostUsd += generated.costUsd;
  if (generated.llm.modo === 'claude') context.llmCalls.push({ tipo: 'resposta', custoUsd: generated.costUsd });
  recordLlmUsage(session, 'answer', generator.model, generated.costUsd);
  if (generated.confidence < MIN_CONFIDENCE) return null;

  // Condução, fora de escopo e dado pessoal não contam para o transbordo, nem para um lado nem para o outro
  if (generated.topic && INTERNAL_TOPICS.has(generated.topic)) {
    const reply = fixedReplies(context.canQueryOwnData)[generated.topic](name);
    return { replies: [reply], confidence: generated.confidence, usedItems: [], topic: generated.topic };
  }

  session.consecutiveUncertain = 0;
  // Conversa já iniciada (ou resposta no balão da confirmação): sem novo "Oi, Bruno!", mesmo que o Claude cumprimente
  const conversationStarted = session.history.length > 0 || omitName;
  const reply = conversationStarted ? removeLeadingGreeting(generated.text, employee.primeiroNome) : generated.text;
  // Claude com pouca certeza: a oferta de atendente vai no mesmo balão (no roteirizado, a "confiança" é a similaridade)
  const lowConfidence = generated.llm.modo === 'claude' && generated.confidence < HUMAN_AGENT_OFFER_CONFIDENCE;
  return {
    replies: [lowConfidence ? `${reply} ${messages.humanAgentOffer}` : reply],
    confidence: generated.confidence,
    usedItems: generated.usedItems,
    topic: generated.topic,
  };
};
