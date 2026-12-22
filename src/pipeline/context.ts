import type { KnowledgeItem, Employee } from '../domain/types.js';
import type { Thresholds } from '../rag/retriever.js';
import type { ConversationMemory } from '../rag/memory.js';
import type { RankedItem } from './search.js';
import type { LlmCall, AnswerGenerator, LlmInfo } from './generator.js';
import type { Session } from './sessions.js';

// Tipos compartilhados por todas as camadas da esteira

export interface Context {
  employee: Employee;
  session: Session;
  /** Mensagem como o colaborador escreveu */
  message: string;
  /** Mensagem normalizada (minúsculas, sem acentos e sem pontuação) */
  text: string;
  /** A resposta vai no mesmo balão da confirmação, que já chama a pessoa pelo nome */
  omitName: boolean;
  /** Mensagens do perfil no último minuto, contando esta (em qualquer sessão) */
  messagesInLastMinute: number;
  generator: AnswerGenerator;
  /** Itens ordenados por similaridade com a mensagem (calculado uma vez, quando pedido) */
  ranking: () => Promise<RankedItem[]>;
  /** Limiares de similaridade do buscador em uso (a escala muda entre TF-IDF e embeddings) */
  thresholds: Thresholds;
  /** A busca só achou itens juntando a pergunta anterior do colaborador à atual */
  rankingWithContext: boolean;
  /** Item achado pela camada 6 numa pergunta sobre o caso da pessoa, para a camada 7 aplicar */
  mainItem?: KnowledgeItem;
  /** Memória da conversa (só trocas de conteúdo), usada na reescrita e na camada 7 */
  memory: ConversationMemory;
  /** Pergunta usada na busca quando a mensagem é continuação (reescrita pelo Claude ou concatenada) */
  rewrittenQuestion?: string;
  /** Preenchido pela camada 7 quando o gerador é chamado */
  llm?: LlmInfo;
  llmCostUsd: number;
  /** Chamadas ao Claude feitas nesta rodada (reescrita e resposta) */
  llmCalls: LlmCall[];
}

export interface LayerResult {
  replies: string[];
  handoff?: boolean;
  /** Gerou um alerta ao RH (conduta ou burla) */
  alert?: boolean;
  confidence?: number;
  usedItems?: KnowledgeItem[];
  topic?: string;
  /** Pergunta a ser passada de novo pela esteira logo após esta resposta */
  reprocess?: string;
  /** Outras dúvidas guardadas antes da confirmação, lembradas depois da resposta da mais recente */
  otherPendingQuestions?: string[];
}

export type Layer = (context: Context) => Promise<LayerResult | null>;
