import type { BaseMessage } from '@langchain/core/messages';
import { AIMessage, HumanMessage, SystemMessage, type UsageMetadata } from '@langchain/core/messages';
import { z } from 'zod';
import type { RegisteredEmployee } from '../domain/types.js';
import { env } from '../env.js';
import type { RankedItem } from './search.js';
import { INTERNAL_TOPICS } from './conversation.js';
import {
  ScriptedGenerator,
  type AnswerGenerator,
  type LlmInfo,
  type LlmMode,
  type GenerationOptions,
  type AuxiliaryResponse,
  type GeneratedAnswer,
} from './generator.js';
import type { DailyBudget } from './budget.js';
import type { LlmCallKind } from '../database/records.js';
import { LlmMonitor } from './llm-monitor.js';
import { PROMPT_REESCRITA, PROMPT_RESUMO, PROMPT_SISTEMA } from './system-prompt.js';
import type { Turn } from './sessions.js';
import { maskPersonalData } from '../security/mask.js';
import { NAME_MARK, normalizeNameMark, restoreOwnName, withNameMark } from '../security/own-name.js';

/** US$ por milhão de tokens */
export interface LlmPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface GeneratorLogger {
  warn(message: string): void;
}

/** Opções de chamada do LangChain que usamos (o sinal do timeout) */
interface CallOptions {
  signal?: AbortSignal;
}

/** Saída de withStructuredOutput com includeRaw: a mensagem bruta (com usage_metadata) e o objeto lido */
interface StructuredOutput {
  raw: BaseMessage;
  parsed: unknown;
}

/** Só o que usamos do ChatAnthropic (facilita o mock nos testes) */
export interface ChatModel {
  invoke(messages: BaseMessage[], options?: CallOptions): Promise<BaseMessage>;
  withStructuredOutput(
    schema: typeof answerToolSchema,
    config: { name: string; includeRaw: true },
  ): { invoke(messages: BaseMessage[], options?: CallOptions): Promise<StructuredOutput> };
}

/** Cria o modelo de chat com os limites de cada uso (resposta, reescrita, resumo) */
// Sem temperature: o claude-haiku-5-5 recusa o parâmetro ("temperature is deprecated for this model")
export type CreateChatModel = (config: { maxTokens: number }) => ChatModel;

export interface ClaudeGeneratorOptions {
  createModel: CreateChatModel;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  callsPerMinute: number;
  prices: LlmPrices;
  budget: DailyBudget;
  logger?: GeneratorLogger;
  /** Log das falhas do Claude e da volta dele; o do processo aparece no /api/health */
  monitor?: LlmMonitor;
}

/** Nomes das chamadas nos avisos */
const CALL_NAMES: Record<LlmCallKind, string> = { answer: 'resposta', rewrite: 'reescrita', summary: 'resumo' };

const MAX_TURNS = 4;
const WINDOW_MS = 60 * 1000;
export const REWRITE_MAX_TOKENS = 80;
export const SUMMARY_MAX_TOKENS = 150;

export const answerToolSchema = z.object({
  resposta: z.string().min(1).describe('Mensagem de WhatsApp para o colaborador'),
  tema: z.string().describe('Tema da base ao qual a pergunta pertence'),
  confianca: z.number().min(0).max(1).describe('De 0 a 1, o quanto os trechos sustentam a resposta'),
  itensUsados: z.array(z.string()).describe('Ids dos trechos usados'),
});

/** Custo em US$ a partir do usage_metadata do LangChain (input_tokens já inclui os tokens de cache) */
export function calculateCostUsd(usage: UsageMetadata | undefined, prices: LlmPrices): number {
  if (!usage) return 0;
  const cacheRead = usage.input_token_details?.cache_read ?? 0;
  const cacheWrite = usage.input_token_details?.cache_creation ?? 0;
  const input = Math.max(0, usage.input_tokens - cacheRead - cacheWrite);
  const tokens =
    input * prices.input +
    usage.output_tokens * prices.output +
    cacheRead * prices.cacheRead +
    cacheWrite * prices.cacheWrite;
  return tokens / 1_000_000;
}

/** De quem é o nome que sai do texto. Sem a pessoa (só nos testes), não há nome para tirar */
type NameOwner = Pick<RegisteredEmployee, 'nome' | 'primeiroNome'>;

/** Nenhum texto da conversa vai para o Claude com o nome da pessoa: a marca [NOME] fica no lugar dele (own-name.ts) */
const withoutName = (text: string, employee?: NameOwner) => (employee ? withNameMark(text, employee) : text);

// Só o texto do colaborador é mascarado: as respostas do bot e os trechos da base têm telefones do RH que o Claude precisa citar
function formatConversation(history: Turn[], employee?: NameOwner): string {
  const conversation = history
    .map((turn) => `Colaborador: ${maskPersonalData(turn.question)}\nAssistente: ${turn.replies.join(' ')}`)
    .join('\n');
  return withoutName(conversation, employee);
}

/** Trechos que vão para o Claude: os mais próximos ou, na lista de benefícios, um por tema (todos) */
function sentSnippets(items: RankedItem[], options: GenerationOptions): RankedItem[] {
  return options.benefitsList ? items : items.slice(0, env.MAX_TRECHOS);
}

/**
 * Mensagem do usuário: trechos, conversa e pergunta. Nenhum dado do perfil vai para o Claude: no lugar do nome, só a marca,
 * para ele tratar a pessoa pelo nome. Cargo, nível, contrato, área e unidade só servem para o filtro de público, que já
 * escolheu os trechos: enviados, o Claude os citava na resposta
 */
export function buildUserMessage(
  question: string,
  employee: NameOwner,
  items: RankedItem[],
  history: Turn[],
  options: GenerationOptions = {},
): string {
  const snippets = sentSnippets(items, options)
    .map(
      ({ item }) =>
        `[${item.id}] Tema: ${item.tema}\nPergunta: ${item.perguntaPrincipal}\nResposta aprovada: ${item.respostaAprovada}`,
    )
    .join('\n\n');

  const conversation = formatConversation(history.slice(-MAX_TURNS), employee);
  const fromEmployee = (text: string) => withoutName(maskPersonalData(text), employee);

  return [
    `<perfil>\nPrimeiro nome: ${NAME_MARK}\n</perfil>`,
    `<trechos>\n${snippets || '(nenhum trecho encontrado)'}\n</trechos>`,
    ...(options.summary
      ? [`<resumo_da_conversa>\n${withoutName(options.summary, employee)}\n</resumo_da_conversa>`]
      : []),
    `<conversa>\n${conversation || '(início da conversa)'}\n</conversa>`,
    `<pergunta>\n${fromEmployee(question)}\n</pergunta>`,
    // A pergunta completa, reescrita a partir do histórico, ajuda a entender continuações.
    // Mascarada: sem a reescrita do Claude, ela junta as mensagens como a pessoa escreveu
    ...(options.rewrittenQuestion && options.rewrittenQuestion !== question
      ? [`<pergunta_reescrita>\n${fromEmployee(options.rewrittenQuestion)}\n</pergunta_reescrita>`]
      : []),
    ...(options.benefitsList
      ? [
          '<instrucao>\nA pessoa pediu a lista dos benefícios. Há um trecho por tema que a base tem para ela: cite cada tema com um resumo de 1 linha, use todos os trechos e diga que a lista completa é confirmada com o Departamento Pessoal.\n</instrucao>',
        ]
      : []),
    // A confirmação dos dados vai no mesmo balão e já chama a pessoa pelo nome
    ...(options.omitName
      ? [
          `<instrucao>\nA resposta vai logo depois de "Obrigado, ${NAME_MARK}! Dados confirmados." na mesma mensagem: não comece com o nome nem com saudação.\n</instrucao>`,
        ]
      : []),
  ].join('\n\n');
}

function textOf(message: BaseMessage): string {
  return typeof message.content === 'string'
    ? message.content
    : message.content
        .map((block) => ('text' in block && typeof block.text === 'string' ? block.text : ''))
        .join('');
}

const usageOf = (message: BaseMessage) => (AIMessage.isInstance(message) ? message.usage_metadata : undefined);

export class ClaudeGenerator implements AnswerGenerator {
  readonly mode = 'claude';
  readonly model: string;
  private readonly scripted: AnswerGenerator = new ScriptedGenerator();
  private readonly recentCalls: number[] = [];
  private readonly logger: GeneratorLogger;
  private readonly monitor: LlmMonitor;
  private readonly answerModel: ChatModel;
  private readonly rewriteModel: ChatModel;
  private readonly summaryModel: ChatModel;

  constructor(private readonly options: ClaudeGeneratorOptions) {
    this.model = options.model;
    this.logger = options.logger ?? { warn: (message) => console.warn(message) };
    this.monitor = options.monitor ?? new LlmMonitor();
    this.answerModel = options.createModel({ maxTokens: options.maxTokens });
    this.rewriteModel = options.createModel({ maxTokens: REWRITE_MAX_TOKENS });
    this.summaryModel = options.createModel({ maxTokens: SUMMARY_MAX_TOKENS });
  }

  private async useScripted(
    mode: LlmMode,
    reason: string | undefined,
    ...args: Parameters<AnswerGenerator['generate']>
  ): Promise<GeneratedAnswer> {
    if (reason) this.logger.warn(`[camada 7] ${reason}; usando o gerador roteirizado`);
    const answer = await this.scripted.generate(...args);
    return { ...answer, llm: { modo: mode } };
  }

  private withinRateLimit(): boolean {
    const now = Date.now();
    while (this.recentCalls.length && now - this.recentCalls[0] >= WINDOW_MS) {
      this.recentCalls.shift();
    }
    if (this.recentCalls.length >= this.options.callsPerMinute) return false;
    this.recentCalls.push(now);
    return true;
  }

  /**
   * Orçamento, limite por minuto e timeout valem para toda chamada ao Claude.
   * reason: por que o Claude não foi chamado. Sem ela, a chamada falhou, e o monitor já cuidou do log
   */
  private async call<T>(
    kind: LlmCallKind,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; mode: LlmMode; reason?: string }> {
    if (this.options.budget.isSuspended()) {
      return {
        ok: false,
        mode: 'fallback',
        reason: 'Gasto do dia desconhecido (arquivo de estado perdido e banco fora do ar)',
      };
    }
    if (this.options.budget.isExhausted()) {
      return { ok: false, mode: 'orcamento-esgotado', reason: 'Orçamento diário do Claude esgotado' };
    }
    if (!this.withinRateLimit()) {
      return { ok: false, mode: 'fallback', reason: 'Limite de chamadas por minuto ao Claude atingido' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      const value = await run(controller.signal);
      this.monitor.recordSuccess();
      return { ok: true, value };
    } catch (error) {
      this.monitor.recordFailure(kind, this.model, error, controller.signal.aborted);
      return { ok: false, mode: 'fallback' };
    } finally {
      clearTimeout(timer);
    }
  }

  private cost(usage: UsageMetadata | undefined): number {
    const costUsd = calculateCostUsd(usage, this.options.prices);
    this.options.budget.add(costUsd);
    return costUsd;
  }

  /** Chamada curta de texto (reescrita ou resumo); null quando não dá para chamar o Claude */
  private async auxiliaryCall(
    kind: LlmCallKind,
    model: ChatModel,
    system: string,
    content: string,
  ): Promise<AuxiliaryResponse | null> {
    const result = await this.call(kind, (signal) =>
      model.invoke([new SystemMessage(system), new HumanMessage(content)], { signal }),
    );
    if (!result.ok) {
      if (result.reason) this.logger.warn(`[camada 7] ${result.reason}; sem ${CALL_NAMES[kind]}`);
      return null;
    }
    const costUsd = this.cost(usageOf(result.value));
    return { text: textOf(result.value).trim(), costUsd };
  }

  /** Transforma histórico + mensagem numa pergunta completa e independente, para a busca. O nome volta na pergunta */
  async rewrite(
    message: string,
    history: Turn[],
    summary?: string,
    employee?: RegisteredEmployee,
  ): Promise<AuxiliaryResponse | null> {
    const conversation = formatConversation(history.slice(-MAX_TURNS), employee);
    const content = [
      ...(summary ? [`<resumo_da_conversa>\n${withoutName(summary, employee)}\n</resumo_da_conversa>`] : []),
      `<conversa>\n${conversation || '(início da conversa)'}\n</conversa>`,
      `<mensagem>\n${withoutName(maskPersonalData(message), employee)}\n</mensagem>`,
    ].join('\n\n');
    const rewritten = await this.auxiliaryCall('rewrite', this.rewriteModel, PROMPT_REESCRITA, content);
    return rewritten && { ...rewritten, text: restoreOwnName(rewritten.text, employee) };
  }

  /**
   * Resume as trocas que saíram da janela da memória, junto com o resumo anterior. O resumo fica guardado e só volta para o
   * Claude: continua com a marca no lugar do nome
   */
  async summarize(
    turns: Turn[],
    previousSummary?: string,
    employee?: RegisteredEmployee,
  ): Promise<AuxiliaryResponse | null> {
    const content = [
      ...(previousSummary
        ? [`<resumo_anterior>\n${withoutName(previousSummary, employee)}\n</resumo_anterior>`]
        : []),
      `<trocas>\n${formatConversation(turns, employee)}\n</trocas>`,
    ].join('\n\n');
    const summary = await this.auxiliaryCall('summary', this.summaryModel, PROMPT_RESUMO, content);
    return summary && { ...summary, text: normalizeNameMark(summary.text) };
  }

  async generate(
    question: string,
    employee: RegisteredEmployee,
    items: RankedItem[],
    history: Turn[],
    options: GenerationOptions = {},
  ): Promise<GeneratedAnswer> {
    const args = [question, employee, items, history, options] as const;
    const structured = this.answerModel.withStructuredOutput(answerToolSchema, { name: 'responder', includeRaw: true });
    const promptMessages = [
      // Prompt de sistema fixo, com cache
      new SystemMessage({
        content: [{ type: 'text', text: PROMPT_SISTEMA, cache_control: { type: 'ephemeral' } }],
      }),
      new HumanMessage(buildUserMessage(question, employee, items, history, options)),
    ];

    const result = await this.call('answer', (signal) => structured.invoke(promptMessages, { signal }));
    if (!result.ok) return this.useScripted(result.mode, result.reason, ...args);

    const { raw, parsed } = result.value;
    const usage = usageOf(raw);
    const costUsd = this.cost(usage);
    const llm: LlmInfo = {
      modo: 'claude',
      modelo: this.options.model,
      tokensEntrada: usage?.input_tokens,
      tokensSaida: usage?.output_tokens,
      tokensCacheLeitura: usage?.input_token_details?.cache_read ?? 0,
      tokensCacheEscrita: usage?.input_token_details?.cache_creation ?? 0,
    };

    const output = answerToolSchema.safeParse(parsed);
    if (!output.success) {
      // Saída cortada pelo max_tokens chega incompleta: o aviso diz a causa, para ajustar LLM_MAX_TOKENS
      const truncated = (raw.response_metadata as { stop_reason?: string } | undefined)?.stop_reason === 'max_tokens';
      this.logger.warn(
        truncated
          ? '[camada 7] Claude atingiu o max_tokens no meio da resposta; tratando como sem certeza (aumente LLM_MAX_TOKENS)'
          : '[camada 7] Claude devolveu uma saída fora do formato; tratando como sem certeza',
      );
      return { text: '', confidence: 0, usedItems: [], llm, costUsd };
    }

    // Condução, fora de escopo e dado pessoal não usam a base: a camada 7 responde com o texto fixo
    if (INTERNAL_TOPICS.has(output.data.tema)) {
      return { text: '', confidence: output.data.confianca, usedItems: [], topic: output.data.tema, llm, costUsd };
    }

    // Toda resposta precisa citar ao menos um trecho enviado nesta chamada, e só trechos enviados
    const sent = new Map(sentSnippets(items, options).map(({ item }) => [item.id, item]));
    const ids = output.data.itensUsados;
    if (ids.length === 0 || ids.some((id) => !sent.has(id))) {
      this.logger.warn('[camada 7] Claude devolveu uma resposta sem base; tratando como sem certeza');
      return { text: '', confidence: 0, usedItems: [], llm, costUsd };
    }

    return {
      text: restoreOwnName(output.data.resposta, employee),
      confidence: output.data.confianca,
      usedItems: ids.flatMap((id) => sent.get(id) ?? []),
      topic: output.data.tema,
      llm,
      costUsd,
    };
  }
}
