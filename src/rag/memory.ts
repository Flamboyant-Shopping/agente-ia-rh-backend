import { InMemoryChatMessageHistory } from '@langchain/core/chat_history';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import { INTERNAL_TOPICS } from '../pipeline/conversation.js';
import type { LayerResult } from '../pipeline/context.js';
import type { AuxiliaryResponse } from '../pipeline/generator.js';
import { looksLikeContent } from '../pipeline/normalize.js';
import type { ItemVersions, Turn } from '../pipeline/sessions.js';
import type { VersionsById } from '../knowledge/knowledge-base.js';

// Memória da conversa da camada 7: um InMemoryChatMessageHistory do LangChain por sessão.
// Guarda só trocas de conteúdo (camadas 6 a 8): nunca identificação (data e dígitos do CPF), comandos,
// alertas, mensagens do atendente, condução, fora de escopo ou dado pessoal.

/** Trocas mantidas na íntegra; as mais antigas viram resumo (com chave) ou são descartadas */
export const TURN_WINDOW = 6;

export type Summarizer = (turns: Turn[], previousSummary?: string) => Promise<AuxiliaryResponse | null>;

/** No lugar da resposta que usou um item vencido, alterado ou retirado da base */
export const EXPIRED_REPLY = '(resposta fora da validade, omitida)';

/** O que a esteira lê da memória, no dia da mensagem e com a base dela */
export interface MemoryView {
  turns(): Promise<Turn[]>;
  readonly summary?: string;
  /** Itens de onde os textos acima podem ter saído. Uma resposta do Claude feita com eles depende dos mesmos itens */
  itemVersions(): Promise<ItemVersions>;
}

const isExpired = (validUntil: string | undefined, today: string) => validUntil !== undefined && validUntil < today;

/** Algum item do texto mudou ou saiu da base */
const isOutdated = (itemVersions: ItemVersions = {}, versions: VersionsById) =>
  Object.entries(itemVersions).some(([id, version]) => versions.get(id) !== version);

const isStale = ({ validUntil, itemVersions }: Pick<Turn, 'validUntil' | 'itemVersions'>, today: string, versions: VersionsById) =>
  isExpired(validUntil, today) || isOutdated(itemVersions, versions);

/** A pergunta fica, para a continuação saber o assunto; a resposta que não vale mais, não */
const withoutStaleReplies = (turns: Turn[], today: string, versions: VersionsById): Turn[] =>
  turns.map((turn) =>
    isStale(turn, today, versions) ? { ...turn, replies: [EXPIRED_REPLY], validUntil: undefined, itemVersions: undefined } : turn,
  );

const mergeVersions = (list: (ItemVersions | undefined)[]): ItemVersions => Object.assign({}, ...list) as ItemVersions;

/** O menor prazo; undefined quando não há nenhum */
export const earliestDay = (days: (string | undefined)[]): string | undefined =>
  days.filter((day) => day !== undefined).sort()[0];

function toTurns(messages: BaseMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i + 1 < messages.length; i += 2) {
    const { notStorable, validUntil, itemVersions } = messages[i].additional_kwargs;
    turns.push({
      question: String(messages[i].content),
      replies: [String(messages[i + 1].content)],
      ...(notStorable === true && { notStorable: true as const }),
      ...(typeof validUntil === 'string' && { validUntil }),
      ...(itemVersions !== undefined && { itemVersions: itemVersions as ItemVersions }),
    });
  }
  return turns;
}

const toMessages = ({ question, replies, notStorable, validUntil, itemVersions }: Turn): BaseMessage[] => [
  new HumanMessage({
    content: question,
    additional_kwargs: {
      ...(notStorable && { notStorable }),
      ...(validUntil && { validUntil }),
      ...(itemVersions && { itemVersions }),
    },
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
    /** Itens de onde o resumo pode ter saído, com a versão de cada um */
    public summaryItemVersions?: ItemVersions,
  ) {
    this.history = new InMemoryChatMessageHistory(turns.flatMap(toMessages));
  }

  /** Todas as trocas, como foram escritas: só para gravar. A esteira usa asOf */
  async turns(): Promise<Turn[]> {
    return toTurns(await this.history.getMessages());
  }

  async itemVersions(): Promise<ItemVersions> {
    return mergeVersions([this.summaryItemVersions, ...(await this.turns()).map(({ itemVersions }) => itemVersions)]);
  }

  /**
   * A memória sem nenhuma resposta de item vencido no dia, alterado ou fora da base da mensagem: a única que pode ir para
   * a busca e para o Claude. Sem versions, sai toda resposta que dependa de algum item
   */
  asOf(today: string, versions: VersionsById = new Map()): MemoryView {
    // O texto do Claude mistura as respostas: com uma que não vale mais, o resumo inteiro sai
    const summaryIsStale = isStale({ validUntil: this.summaryValidUntil, itemVersions: this.summaryItemVersions }, today, versions);
    const summary = summaryIsStale ? undefined : this.summary;
    const turns = async () => withoutStaleReplies(await this.turns(), today, versions);
    return {
      turns,
      summary,
      itemVersions: async () =>
        mergeVersions([
          summary === undefined ? undefined : this.summaryItemVersions,
          ...(await turns()).map(({ itemVersions }) => itemVersions),
        ]),
    };
  }

  /** Guarda a troca; acima da janela, resume as antigas (se houver resumidor) ou as descarta. Devolve o custo. */
  async add(
    turn: Turn,
    summarize?: Summarizer,
    today = dayInSaoPaulo(new Date()),
    versions: VersionsById = new Map(),
  ): Promise<number> {
    await this.history.addMessages(toMessages(turn));
    const messages = await this.history.getMessages();
    const excess = messages.length / 2 - TURN_WINDOW;
    if (excess <= 0) return 0;

    const older = withoutStaleReplies(toTurns(messages.slice(0, excess * 2)), today, versions);
    await this.history.clear();
    await this.history.addMessages(messages.slice(excess * 2));
    if (!summarize) return 0;
    const { summary: previous } = this.asOf(today, versions);
    const summary = await summarize(older, previous);
    if (summary?.text) {
      this.summary = summary.text;
      // Só o que entrou no resumo novo conta: as respostas que já não valiam ficaram de fora, com o prazo e os itens delas
      const sources: Pick<Turn, 'validUntil' | 'itemVersions'>[] = [...older];
      if (previous !== undefined) {
        sources.push({ validUntil: this.summaryValidUntil, itemVersions: this.summaryItemVersions });
      }
      this.summaryValidUntil = earliestDay(sources.map(({ validUntil }) => validUntil));
      this.summaryItemVersions = mergeVersions(sources.map(({ itemVersions }) => itemVersions));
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
