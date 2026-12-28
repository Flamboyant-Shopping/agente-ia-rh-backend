import { InMemoryChatMessageHistory } from '@langchain/core/chat_history';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import { INTERNAL_TOPICS } from '../pipeline/conversation.js';
import type { LayerResult } from '../pipeline/context.js';
import type { AuxiliaryResponse } from '../pipeline/generator.js';
import { looksLikeContent } from '../pipeline/normalize.js';
import type { Turn } from '../pipeline/sessions.js';

// Memória da conversa da camada 7: um InMemoryChatMessageHistory do LangChain por sessão.
// Guarda só trocas de conteúdo (camadas 6 a 8): nunca identificação (data e dígitos do CPF), comandos,
// alertas, mensagens do atendente, condução, fora de escopo ou dado pessoal.

/** Trocas mantidas na íntegra; as mais antigas viram resumo (com chave) ou são descartadas */
export const TURN_WINDOW = 6;

export type Summarizer = (turns: Turn[], previousSummary?: string) => Promise<AuxiliaryResponse | null>;

/** No lugar da resposta que usou um item já vencido */
export const EXPIRED_REPLY = '(resposta fora da validade, omitida)';

/** O que a esteira lê da memória, no dia da mensagem */
export interface MemoryView {
  turns(): Promise<Turn[]>;
  readonly summary?: string;
}

const isExpired = (validUntil: string | undefined, today: string) => validUntil !== undefined && validUntil < today;

/** A pergunta fica, para a continuação saber o assunto; a resposta com item vencido, não */
const withoutExpiredReplies = (turns: Turn[], today: string): Turn[] =>
  turns.map((turn) => (isExpired(turn.validUntil, today) ? { ...turn, replies: [EXPIRED_REPLY] } : turn));

/** O menor prazo; undefined quando não há nenhum */
export const earliestDay = (days: (string | undefined)[]): string | undefined =>
  days.filter((day) => day !== undefined).sort()[0];

function toTurns(messages: BaseMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i + 1 < messages.length; i += 2) {
    const { notStorable, validUntil } = messages[i].additional_kwargs;
    turns.push({
      question: String(messages[i].content),
      replies: [String(messages[i + 1].content)],
      ...(notStorable === true && { notStorable: true as const }),
      ...(typeof validUntil === 'string' && { validUntil }),
    });
  }
  return turns;
}

const toMessages = ({ question, replies, notStorable, validUntil }: Turn): BaseMessage[] => [
  new HumanMessage({
    content: question,
    additional_kwargs: { ...(notStorable && { notStorable }), ...(validUntil && { validUntil }) },
  }),
  new AIMessage(replies.join(' ')),
];

export class ConversationMemory implements MemoryView {
  readonly history: InMemoryChatMessageHistory;

  /** Vazia ou, numa conversa retomada, com as trocas e o resumo gravados */
  constructor(
    turns: Turn[] = [],
    /** Resumo das trocas que saíram da janela */
    public summary?: string,
    /** Último dia em que o resumo vale: o menor prazo entre as respostas resumidas */
    public summaryValidUntil?: string,
  ) {
    this.history = new InMemoryChatMessageHistory(turns.flatMap(toMessages));
  }

  /** Todas as trocas, como foram escritas: só para gravar. A esteira usa asOf */
  async turns(): Promise<Turn[]> {
    return toTurns(await this.history.getMessages());
  }

  /** A memória sem nenhuma resposta de item vencido no dia: a única que pode ir para a busca e para o Claude */
  asOf(today: string): MemoryView {
    return {
      turns: async () => withoutExpiredReplies(await this.turns(), today),
      // O texto do Claude mistura as respostas: com uma vencida, o resumo inteiro sai
      summary: isExpired(this.summaryValidUntil, today) ? undefined : this.summary,
    };
  }

  /** Guarda a troca; acima da janela, resume as antigas (se houver resumidor) ou as descarta. Devolve o custo. */
  async add(turn: Turn, summarize?: Summarizer, today = dayInSaoPaulo(new Date())): Promise<number> {
    await this.history.addMessages(toMessages(turn));
    const messages = await this.history.getMessages();
    const excess = messages.length / 2 - TURN_WINDOW;
    if (excess <= 0) return 0;

    const older = toTurns(messages.slice(0, excess * 2));
    await this.history.clear();
    await this.history.addMessages(messages.slice(excess * 2));
    if (!summarize) return 0;
    const { summary: previous } = this.asOf(today);
    const summary = await summarize(withoutExpiredReplies(older, today), previous);
    if (summary?.text) {
      this.summary = summary.text;
      // As vencidas não entraram no resumo novo: o prazo delas não conta
      const days = [previous === undefined ? undefined : this.summaryValidUntil, ...older.map(({ validUntil }) => validUntil)];
      this.summaryValidUntil = earliestDay(days.filter((day) => !isExpired(day, today)));
    }
    return summary?.costUsd ?? 0;
  }
}

/** Troca que entra na memória: respostas de conteúdo das camadas 6 a 8 */
export function isContentTurn(layer: number, result: LayerResult, question: string): boolean {
  if (result.topic && INTERNAL_TOPICS.has(result.topic)) return false;
  if (layer === 6 || layer === 7) return result.replies.length > 0;
  // Na camada 8, só perguntas de conteúdo (as curtas só recebem "não entendi")
  return layer === 8 && looksLikeContent(question);
}

const memories = new Map<string, ConversationMemory>();

export function memoryFor(sessionId: string): ConversationMemory {
  let memory = memories.get(sessionId);
  if (!memory) {
    memory = new ConversationMemory();
    memories.set(sessionId, memory);
  }
  return memory;
}

/** Memória de uma conversa retomada do banco */
export function restoreMemory(sessionId: string, memory: ConversationMemory) {
  memories.set(sessionId, memory);
}

export function deleteMemory(sessionId: string) {
  memories.delete(sessionId);
}

/** Apaga todas as memórias (usado nos testes) */
export function clearMemories() {
  memories.clear();
}
