import { InMemoryChatMessageHistory } from '@langchain/core/chat_history';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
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

function toTurns(messages: BaseMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i + 1 < messages.length; i += 2) {
    turns.push({
      question: String(messages[i].content),
      replies: [String(messages[i + 1].content)],
      ...(messages[i].additional_kwargs.notStorable === true && { notStorable: true as const }),
    });
  }
  return turns;
}

const toMessages = ({ question, replies, notStorable }: Turn): BaseMessage[] => [
  new HumanMessage({ content: question, additional_kwargs: notStorable ? { notStorable } : {} }),
  new AIMessage(replies.join(' ')),
];

export class ConversationMemory {
  readonly history: InMemoryChatMessageHistory;
  /** Resumo das trocas que saíram da janela */
  summary?: string;

  /** Vazia ou, numa conversa retomada, com as trocas e o resumo gravados */
  constructor(turns: Turn[] = [], summary?: string) {
    this.history = new InMemoryChatMessageHistory(turns.flatMap(toMessages));
    this.summary = summary;
  }

  async turns(): Promise<Turn[]> {
    return toTurns(await this.history.getMessages());
  }

  /** Guarda a troca; acima da janela, resume as antigas (se houver resumidor) ou as descarta. Devolve o custo. */
  async add(turn: Turn, summarize?: Summarizer): Promise<number> {
    await this.history.addMessages(toMessages(turn));
    const messages = await this.history.getMessages();
    const excess = messages.length / 2 - TURN_WINDOW;
    if (excess <= 0) return 0;

    const older = toTurns(messages.slice(0, excess * 2));
    await this.history.clear();
    await this.history.addMessages(messages.slice(excess * 2));
    if (!summarize) return 0;
    const summary = await summarize(older, this.summary);
    if (summary?.text) this.summary = summary.text;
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
