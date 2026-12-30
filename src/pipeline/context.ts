import type { KnowledgeItem, Employee } from '../domain/types.js';
import type { KnowledgeBase } from '../knowledge/knowledge-base.js';
import type { Thresholds } from '../rag/retriever.js';
import type { MemoryView } from '../rag/memory.js';
import type { RankedItem } from './search.js';
import type { LlmCall, AnswerGenerator, LlmInfo } from './generator.js';
import type { OwnDataQuestion } from './own-data-question.js';
import type { PrivateSubject, Session } from './sessions.js';

// Tipos compartilhados por todas as camadas da esteira

export interface Context {
  employee: Employee;
  session: Session;
  /** Mensagem sem a data de nascimento e os dígitos do CPF: a única que vai para a busca e para o gerador */
  message: string;
  /**
   * Mensagem como o colaborador escreveu. Só para confirmar os dados (camada 2), medir o tamanho (camada 1) e
   * decidir o que pode ser gravado: nunca vai para a busca, a memória ou o gerador
   */
  originalMessage: string;
  /** A mensagem só tinha os dados de confirmação: message fica vazia */
  onlyVerificationData: boolean;
  /** Mensagem sem os dados de confirmação e normalizada (minúsculas, sem acentos e sem pontuação) */
  text: string;
  /** A resposta vai no mesmo balão da confirmação, que já chama a pessoa pelo nome */
  omitName: boolean;
  /** Escrita antes da identificação e só respondida agora: vale a regra mais rígida para gravar, e só "vale" já é uma pergunta */
  wasPending?: boolean;
  /** Pergunta que esperava uma confirmação recente, já reconhecida (Session.heldQuestion) */
  ownDataQuestion?: OwnDataQuestion;
  /** Preenchido pela camada 4: a partir do terceiro pedido de dados de outra pessoa, a resposta leva o aviso */
  repeatsOtherPersonRequests?: boolean;
  /** Preenchido pela camada 4: este pedido gerou o alerta, uma vez por conversa */
  otherPersonAlert?: boolean;
  /** Mensagens do perfil no último minuto, contando esta (em qualquer sessão) */
  messagesInLastMinute: number;
  generator: AnswerGenerator;
  /** Base com que a mensagem começou, já sem os itens vencidos: as camadas usam só esta, mesmo que ela seja trocada no meio */
  knowledge: KnowledgeBase;
  /** Itens ordenados por similaridade com a mensagem (calculado uma vez, quando pedido) */
  ranking: () => Promise<RankedItem[]>;
  /** Limiares de similaridade do buscador em uso (a escala muda entre TF-IDF e embeddings) */
  thresholds: Thresholds;
  /** A busca só achou itens juntando a pergunta anterior do colaborador à atual */
  rankingWithContext: boolean;
  /** Preenchido pela busca: a pergunta é de quem disse que entrou até o dia da compra mensal ou depois (admission-rule.ts) */
  admission?: 'early' | 'late';
  /** Preenchido pela camada 4: o chat pode consultar os dados da pessoa (rm/chat-source.ts), e o texto de dados pessoais muda */
  canQueryOwnData?: boolean;
  /** Item achado pela camada 6 numa pergunta sobre o caso da pessoa, para a camada 7 aplicar */
  mainItem?: KnowledgeItem;
  /** Memória da conversa (só trocas de conteúdo, sem respostas que não valem mais), usada na reescrita e na camada 7 */
  memory: MemoryView;
  /** Pergunta usada na busca quando a mensagem é continuação (reescrita pelo Claude ou concatenada) */
  rewrittenQuestion?: string;
  /** Preenchido pela camada 7 quando o gerador é chamado */
  llm?: LlmInfo;
  /** Itens enviados ao gerador pela camada 7: a resposta pode ter saído de qualquer um, mesmo que ele não o declare */
  sentItems?: KnowledgeItem[];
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
  /**
   * Pergunta que não pode ser usada nas próximas mensagens (busca, reescrita ou Claude): o histórico guarda só a marca do
   * assunto (PRIVATE_QUESTIONS)
   */
  privateQuestion?: PrivateSubject;
  /** Texto que fica no histórico e no banco no lugar da resposta, que só sai na hora */
  storedReply?: string;
  /** Dúvidas guardadas antes da confirmação: uma volta para a esteira logo após esta resposta, e as outras são lembradas */
  pendingQuestions?: string[];
  /** A dúvida acima esperava uma confirmação recente: já foi reconhecida e já está na tabela de mensagens */
  ownDataQuestion?: OwnDataQuestion;
}

export type Layer = (context: Context) => Promise<LayerResult | null>;
