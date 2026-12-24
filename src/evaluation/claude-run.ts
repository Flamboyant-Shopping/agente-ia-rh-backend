import { parseArgs } from 'node:util';
import type { LlmPrices } from '../pipeline/claude-generator.js';

// Opções, estimativa e limite de custo da avaliação que chama o Claude de verdade

export const DEFAULT_MAX_COST_USD = 0.1;

export interface ClaudeRunOptions {
  /** Sem --confirm, só mostra a estimativa */
  confirmed: boolean;
  maxCostUsd: number;
  /** Arquivo do relatório */
  savePath?: string;
}

/** Opção desconhecida ou valor inválido é erro: um engano de digitação não pode virar gasto */
export function parseClaudeRunOptions(args: string[]): ClaudeRunOptions {
  const { values } = parseArgs({
    args,
    options: {
      confirm: { type: 'boolean', default: false },
      'max-cost-usd': { type: 'string', default: String(DEFAULT_MAX_COST_USD) },
      salvar: { type: 'string' },
    },
  });
  const maxCostUsd = Number(values['max-cost-usd']);
  if (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0) {
    throw new Error('--max-cost-usd precisa ser um número maior que zero, com ponto (ex.: 0.10)');
  }
  return { confirmed: values.confirm, maxCostUsd, savePath: values.salvar };
}

/** Máximo de chamadas numa conversa nova: a resposta e, com pergunta anterior, também a resposta dela e a reescrita */
export const maxCallsFor = ({ hasPrevious }: { hasPrevious: boolean }) => (hasPrevious ? 3 : 1);

// Entrada e saída por chamada. O máximo tem folga no texto enviado e conta com o limite de saída inteiro
const TYPICAL_TOKENS = { input: 2200, output: 150 };
const MAX_INPUT_TOKENS = 4500;

export function typicalCallUsd(prices: LlmPrices): number {
  return (TYPICAL_TOKENS.input * prices.input + TYPICAL_TOKENS.output * prices.output) / 1_000_000;
}

export function maxCallUsd(prices: LlmPrices, maxOutputTokens: number): number {
  return (MAX_INPUT_TOKENS * Math.max(prices.input, prices.cacheWrite) + maxOutputTokens * prices.output) / 1_000_000;
}

/** Controla o gasto da rodada: a próxima conversa só começa se couber no limite mesmo no pior caso */
export class CostGuard {
  private spentUsd = 0;

  constructor(
    private readonly maxCostUsd: number,
    private readonly callUsd: number,
  ) {}

  canStart(calls: number): boolean {
    return this.spentUsd + calls * this.callUsd <= this.maxCostUsd;
  }

  /** Chamada que falhou pode ter sido cobrada sem informar o custo: conta pelo máximo */
  add(costUsd: number, failed = false) {
    this.spentUsd += costUsd + (failed ? this.callUsd : 0);
  }

  get totalUsd(): number {
    return this.spentUsd;
  }
}
