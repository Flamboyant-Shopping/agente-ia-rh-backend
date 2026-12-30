import { ChatAnthropic } from '@langchain/anthropic';
import { env } from '../env.js';
import type { KnowledgeItem, RegisteredEmployee } from '../domain/types.js';
import type { RankedItem } from './search.js';
import { ClaudeGenerator, type ChatModel } from './claude-generator.js';
import { isConversationFlow, CONVERSATION_FLOW_TOPIC } from './conversation.js';
import { messages } from './messages.js';
import { normalizeText } from './normalize.js';
import { DailyBudget } from './budget.js';
import { LlmMonitor } from './llm-monitor.js';
import type { Turn } from './sessions.js';

export type LlmMode = 'claude' | 'roteirizado' | 'fallback' | 'orcamento-esgotado';

/** Como a resposta foi gerada, para a saída do /api/chat */
export interface LlmInfo {
  modo: LlmMode;
  modelo?: string;
  tokensEntrada?: number;
  tokensSaida?: number;
  tokensCacheLeitura?: number;
  tokensCacheEscrita?: number;
  /** Chamadas ao Claude nesta mensagem, com o custo de cada uma (no /api/chat, sempre presente) */
  chamadas?: LlmCall[];
}

/** Uma chamada ao Claude: resposta (camada 7), reescrita da pergunta ou resumo da memória */
export interface LlmCall {
  tipo: 'reescrita' | 'resumo' | 'resposta';
  custoUsd: number;
}

export interface GeneratedAnswer {
  text: string;
  /** 0 a 1 */
  confidence: number;
  usedItems: KnowledgeItem[];
  /** Tema da base; "conducao" quando a mensagem só conduz a conversa */
  topic?: string;
  llm: LlmInfo;
  /** Custo real da chamada ao Claude (0 sem IA) */
  costUsd: number;
}

export interface GenerationOptions {
  /** A resposta vai no mesmo balão da confirmação: não abrir com o nome da pessoa */
  omitName?: boolean;
  /** Resumo das trocas antigas da memória da conversa */
  summary?: string;
  /** Pergunta completa reescrita a partir do histórico (continuações) */
  rewrittenQuestion?: string;
  /** "Quais benefícios eu tenho?": os itens são um por tema liberado para o perfil, e todos entram na resposta */
  benefitsList?: boolean;
}

/** Primeira frase de uma resposta aprovada (resumo de 1 linha na lista de benefícios) */
const firstSentence = (text: string) => text.split(/(?<=[.!?])\s/)[0];

/** Resultado das chamadas curtas ao Claude (reescrita da pergunta e resumo da memória) */
export interface AuxiliaryResponse {
  text: string;
  costUsd: number;
}

// Camada 7 depende só desta interface: o ClaudeGenerator e o ScriptedGenerator são trocáveis
export interface AnswerGenerator {
  /** Modo quando tudo corre bem: "claude" ou "roteirizado" */
  readonly mode: 'claude' | 'roteirizado';
  /** Modelo do Claude; ausente no roteirizado */
  readonly model?: string;
  generate(
    question: string,
    employee: RegisteredEmployee,
    items: RankedItem[],
    history: Turn[],
    options?: GenerationOptions,
  ): Promise<GeneratedAnswer>;
  /** Pergunta completa e independente a partir do histórico; sem ele (roteirizado), a esteira concatena */
  rewrite?(
    message: string,
    history: Turn[],
    summary?: string,
    /** De quem é o nome que não pode ir para o Claude */
    employee?: RegisteredEmployee,
  ): Promise<AuxiliaryResponse | null>;
  /** Resumo das trocas antigas da memória; sem ele (roteirizado), elas são descartadas */
  summarize?(turns: Turn[], previousSummary?: string, employee?: RegisteredEmployee): Promise<AuxiliaryResponse | null>;
}

const ITEMS_PER_ANSWER = 2;

/** Sem IA: junta as respostas aprovadas dos itens mais próximos, com uma frase de abertura */
export class ScriptedGenerator implements AnswerGenerator {
  readonly mode = 'roteirizado';

  async generate(
    question: string,
    employee: RegisteredEmployee,
    items: RankedItem[],
    _history: Turn[],
    options: GenerationOptions = {},
  ): Promise<GeneratedAnswer> {
    const name = options.omitName ? undefined : employee.primeiroNome;
    if (isConversationFlow(normalizeText(question))) {
      return {
        text: messages.inviteQuestion(name),
        confidence: 1,
        usedItems: [],
        topic: CONVERSATION_FLOW_TOPIC,
        llm: { modo: 'roteirizado' },
        costUsd: 0,
      };
    }

    if (options.benefitsList) {
      const lines = items.map(({ item }) => `${item.tema}: ${firstSentence(item.respostaAprovada)}`);
      return {
        text: [messages.benefitsListOpening(name), ...lines, messages.benefitsListClosing].join('\n\n'),
        confidence: items.length > 0 ? 1 : 0,
        usedItems: items.map(({ item }) => item),
        llm: { modo: 'roteirizado' },
        costUsd: 0,
      };
    }

    const chosen = items.slice(0, ITEMS_PER_ANSWER);
    const body = chosen.map(({ item }) => item.respostaAprovada).join('\n\n');
    return {
      text: `${messages.generatedOpening(name)}\n\n${body}`,
      confidence: chosen[0]?.similarity ?? 0,
      usedItems: chosen.map(({ item }) => item),
      topic: chosen[0]?.item.tema,
      llm: { modo: 'roteirizado' },
      costUsd: 0,
    };
  }
}

/** Gasto do dia com o Claude, compartilhado pelo processo */
export const dailyBudget = new DailyBudget(env.LLM_ORCAMENTO_DIARIO_USD);

/** Falhas das chamadas ao Claude, compartilhadas pelo processo (log e /api/health) */
export const llmMonitor = new LlmMonitor();

/** Claude quando houver ANTHROPIC_API_KEY; senão, o roteirizado */
export function createGenerator(): AnswerGenerator {
  if (!env.ANTHROPIC_API_KEY) return new ScriptedGenerator();
  const apiKey = env.ANTHROPIC_API_KEY;
  return new ClaudeGenerator({
    // LangChain: um ChatAnthropic por uso (resposta, reescrita e resumo), sem novas tentativas automáticas
    createModel: ({ maxTokens }) =>
      new ChatAnthropic({
        apiKey,
        model: env.ANTHROPIC_MODEL,
        maxTokens,
        maxRetries: 0,
        // Saída estruturada usa ferramenta forçada, que exige o thinking desligado
        thinking: { type: 'disabled' },
      }) as unknown as ChatModel,
    model: env.ANTHROPIC_MODEL,
    maxTokens: env.LLM_MAX_TOKENS,
    timeoutMs: env.LLM_TIMEOUT_MS,
    callsPerMinute: env.LLM_LIMITE_POR_MINUTO,
    prices: {
      input: env.LLM_PRECO_ENTRADA_USD_MTOK,
      output: env.LLM_PRECO_SAIDA_USD_MTOK,
      cacheRead: env.LLM_PRECO_CACHE_LEITURA_USD_MTOK,
      cacheWrite: env.LLM_PRECO_CACHE_ESCRITA_USD_MTOK,
    },
    budget: dailyBudget,
    monitor: llmMonitor,
  });
}
