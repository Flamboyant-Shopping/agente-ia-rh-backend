import type { LlmCallKind } from '../database/records.js';

// Falhas das chamadas ao Claude: tipo, status HTTP e log, sem repetir a cada mensagem.
// O atendimento segue com o roteirizado, então o log e o /api/health são o único sinal de que algo está errado.

export type LlmFailureKind =
  | 'invalid_api_key'
  | 'credit_or_rate_limit'
  | 'model_not_found'
  | 'timeout'
  | 'connection'
  | 'other';

export interface LlmFailure {
  kind: LlmFailureKind;
  /** null quando não houve resposta HTTP */
  httpStatus: number | null;
}

/** Formato do log do Fastify (pino): campos e mensagem */
export interface LlmLogger {
  error(fields: object, message: string): void;
  info(fields: object, message: string): void;
}

const FAILURE_MESSAGES: Record<LlmFailureKind, string> = {
  invalid_api_key: 'API key refused',
  credit_or_rate_limit: 'out of credit or over the limit',
  model_not_found: 'model not found',
  timeout: 'timed out',
  connection: 'no connection',
  other: 'unexpected failure',
};

/** A Anthropic avisa a falta de crédito e o limite de gasto com status 400: só o texto do erro diferencia */
const CREDIT_MESSAGE = /credit balance|usage limits?|billing/i;
const NETWORK_CODE = /^(ECONN|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR|CERT_|ERR_TLS)/;

/** O texto do erro só é lido para classificar: pode ter partes do pedido, então nunca sai daqui */
export function classifyLlmFailure(error: unknown, timedOut = false): LlmFailure {
  const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  const httpStatus = typeof status === 'number' ? status : null;
  // O SDK da Anthropic não preenche error.name: o tipo está na classe
  const errorClass = error instanceof Error ? error.constructor.name : '';

  const kind = ((): LlmFailureKind => {
    if (timedOut || errorClass === 'APIConnectionTimeoutError' || httpStatus === 408 || httpStatus === 504) return 'timeout';
    if (httpStatus === 401 || httpStatus === 403) return 'invalid_api_key';
    if (httpStatus === 402 || httpStatus === 429) return 'credit_or_rate_limit';
    if (httpStatus === 400 && typeof message === 'string' && CREDIT_MESSAGE.test(message)) return 'credit_or_rate_limit';
    if (httpStatus === 404) return 'model_not_found';
    if (httpStatus === null && (errorClass === 'APIConnectionError' || (typeof code === 'string' && NETWORK_CODE.test(code)))) {
      return 'connection';
    }
    return 'other';
  })();
  return { kind, httpStatus };
}

/** Intervalo mínimo entre dois logs da mesma sequência de falhas */
export const FAILURE_LOG_INTERVAL_MS = 60 * 1000;

const consoleLogger: LlmLogger = {
  error: (fields, message) => console.error(message, fields),
  info: (fields, message) => console.info(message, fields),
};

export class LlmMonitor {
  /** Falhas seguidas desde a última resposta do Claude */
  private consecutiveFailures = 0;
  private lastLoggedAt = 0;

  constructor(
    private logger: LlmLogger = consoleLogger,
    private readonly now: () => number = Date.now,
  ) {}

  setLogger(logger: LlmLogger) {
    this.logger = logger;
  }

  get lastCallFailed(): boolean {
    return this.consecutiveFailures > 0;
  }

  /** Registra na primeira falha e, enquanto o Claude não volta, no máximo uma vez por minuto */
  recordFailure(call: LlmCallKind, model: string, error: unknown, timedOut: boolean) {
    this.consecutiveFailures += 1;
    const now = this.now();
    if (this.consecutiveFailures > 1 && now - this.lastLoggedAt < FAILURE_LOG_INTERVAL_MS) return;
    this.lastLoggedAt = now;
    const failure = classifyLlmFailure(error, timedOut);
    // Só estes campos: o objeto do erro tem os cabeçalhos e o texto da API
    this.logger.error(
      { ...failure, call, model, consecutiveFailures: this.consecutiveFailures },
      `[llm] Claude call failed: ${FAILURE_MESSAGES[failure.kind]}; using scripted answers`,
    );
  }

  recordSuccess() {
    if (this.consecutiveFailures === 0) return;
    const failures = this.consecutiveFailures;
    this.consecutiveFailures = 0;
    this.logger.info({ failures }, '[llm] Claude is responding again');
  }

  /** Esquece as falhas (usado nos testes) */
  reset() {
    this.consecutiveFailures = 0;
    this.lastLoggedAt = 0;
  }
}
