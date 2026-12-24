import type { TopicKeywords } from '../knowledge/topic-keywords.js';
import type { Retriever, SearchResult } from '../rag/retriever.js';

// Medição de uma pergunta na busca, com as mesmas regras da esteira sem o Claude. Usada pela avaliação e pela referência
// (search-reference.ts). O código medido chega por parâmetro: a referência pode vir de outra versão do projeto.

type Loader = typeof import('../data/loader.js');
type Search = typeof import('../pipeline/search.js');
type Conversation = typeof import('../pipeline/conversation.js');
type Normalize = typeof import('../pipeline/normalize.js');

/** Funções da esteira que decidem o destino de uma pergunta */
export type SearchCode = Pick<Loader, 'findEmployee'> &
  Pick<Search, 'passesApproved' | 'passesGenerated'> &
  Pick<
    Conversation,
    'FOLLOW_UP' | 'isFollowUp' | 'isSpecificCase' | 'isCompoundQuestion' | 'isUncoveredSubject' | 'mentionsTopic'
  > &
  Pick<Normalize, 'normalizeText'>;

/** Pergunta de test/evaluation/perguntas.json */
export interface SearchQuestion {
  id: string;
  categoria: string;
  perfilId: string;
  pergunta: string;
  /** Pergunta anterior do colaborador, nas continuações */
  anterior?: string;
  /** Id do item esperado, null quando o certo é "sem certeza", ou o que a camada 4 resolve ("dado-pessoal", "conducao") */
  esperado: string | null;
}

/** Esperados que a camada 4 resolve antes da busca: ficam fora da avaliação da busca (ver avaliar:ponta-a-ponta) */
const RESOLVED_BEFORE_SEARCH = new Set(['dado-pessoal', 'conducao']);
/** Categorias que a esteira resolve sem busca (a lista de benefícios usa um item por tema do perfil) */
const RESOLVED_WITHOUT_SEARCH = new Set(['lista-beneficios']);

export const usesSearch = ({ esperado, categoria }: SearchQuestion) =>
  !RESOLVED_BEFORE_SEARCH.has(esperado ?? '') && !RESOLVED_WITHOUT_SEARCH.has(categoria);

/** approved: resposta pronta (camada 6). generated: vai para o Claude (camada 7). uncertain: sem certeza (camada 8) */
export type SearchDecision = 'approved' | 'generated' | 'uncertain';

export interface SearchMeasure {
  /** Os 3 primeiros */
  top: SearchResult[];
  /** A busca só achou itens juntando a pergunta anterior */
  usedPrevious: boolean;
  /** O 1º lugar não chega ao limiar de geração */
  belowThreshold: boolean;
  decision: SearchDecision;
}

const TOP_RESULTS = 3;

export function createSearchMeasurer(code: SearchCode, topicKeywords: TopicKeywords) {
  // No híbrido, valem as marcações do buscador; nos outros, o score contra os limiares
  const asItem = (result?: SearchResult) => result && { ...result, similarity: result.score };
  const isRelevant = (retriever: Retriever, result?: SearchResult) =>
    code.passesGenerated(asItem(result), retriever.thresholds);
  const isApproved = (retriever: Retriever, result?: SearchResult) =>
    code.passesApproved(asItem(result), retriever.thresholds);

  /** Continuação com similaridade baixa tenta de novo juntando a pergunta anterior */
  async function search(retriever: Retriever, { pergunta, anterior, perfilId }: SearchQuestion) {
    const employee = code.findEmployee(perfilId);
    if (!employee) throw new Error(`Perfil "${perfilId}" não existe`);
    const direct = await retriever.search(pergunta, employee, TOP_RESULTS);
    if (isRelevant(retriever, direct[0]) || !anterior || !code.isFollowUp(pergunta, false, topicKeywords)) {
      return { top: direct, usedPrevious: false };
    }
    const joined = await retriever.search(`${anterior} ${pergunta}`, employee, TOP_RESULTS);
    return isRelevant(retriever, joined[0]) ? { top: joined, usedPrevious: true } : { top: direct, usedPrevious: false };
  }

  async function measure(retriever: Retriever, question: SearchQuestion): Promise<SearchMeasure> {
    const { top, usedPrevious } = await search(retriever, question);
    const text = code.normalizeText(question.pergunta);
    const belowThreshold = !isRelevant(retriever, top[0]);
    const isUncovered = code.isUncoveredSubject(text, topicKeywords);
    // Mesmas regras da camada 6: sem resposta pronta para caso específico, continuação, busca com a pergunta anterior,
    // pergunta composta (2 temas ou conta) e assunto de Pessoas sem conteúdo na base
    const hasApprovedAnswer =
      isApproved(retriever, top[0]) &&
      !usedPrevious &&
      !code.isSpecificCase(text) &&
      !code.FOLLOW_UP.test(text) &&
      !code.isCompoundQuestion(text, topicKeywords) &&
      !isUncovered &&
      code.mentionsTopic(text, top[0]?.item.tema, topicKeywords);
    let decision: SearchDecision = 'generated';
    if (hasApprovedAnswer) decision = 'approved';
    else if (belowThreshold || isUncovered) decision = 'uncertain';
    return { top, usedPrevious, belowThreshold, decision };
  }

  return { measure, isRelevant };
}
