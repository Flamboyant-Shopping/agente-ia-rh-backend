// Prazos de guarda dos dados no banco. Não há prazo padrão no código: com qualquer variável ausente ou inválida, nada é
// excluído em nenhuma tabela, e a API continua atendendo.

export const RETENTION_MODES = ['off', 'simulate', 'delete'] as const;
export type RetentionMode = (typeof RETENTION_MODES)[number];

/** Menor prazo aceito de cada tipo de dado: um valor errado nunca alcança os registros recentes */
export const MIN_RETENTION_DAYS = { conversations: 30, gaps: 30, alerts: 30, attempts: 7, llmUsage: 30 } as const;
const MAX_RETENTION_DAYS = 3650;

export type RetentionPeriod = keyof typeof MIN_RETENTION_DAYS;
export type RetentionDays = Record<RetentionPeriod, number>;
export type RetentionCutoffs = Record<RetentionPeriod, Date>;

const PERIOD_VARIABLES = {
  conversations: 'RETENTION_CONVERSATIONS_DAYS',
  gaps: 'RETENTION_GAPS_DAYS',
  alerts: 'RETENTION_ALERTS_DAYS',
  attempts: 'RETENTION_ATTEMPTS_DAYS',
  llmUsage: 'RETENTION_LLM_USAGE_DAYS',
} as const satisfies Record<RetentionPeriod, string>;

export type RetentionEnv = Partial<Record<'RETENTION_MODE' | (typeof PERIOD_VARIABLES)[RetentionPeriod], string>>;

export interface RetentionPolicy {
  /** null quando RETENTION_MODE está ausente ou não é um dos modos */
  mode: RetentionMode | null;
  /** null quando a exclusão está desligada ou a configuração é inválida: nada roda */
  days: RetentionDays | null;
  /** Nomes das variáveis ausentes ou inválidas, sem os valores */
  invalid: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Só dígitos: Number() aceitaria vazio (0), "1e3" e "9.5" */
function parseDays(value: string | undefined, min: number): number | undefined {
  const text = value?.trim() ?? '';
  if (!/^\d{1,4}$/.test(text)) return undefined;
  const days = Number(text);
  return days >= min && days <= MAX_RETENTION_DAYS ? days : undefined;
}

export function parseRetentionPolicy(env: RetentionEnv): RetentionPolicy {
  const mode = RETENTION_MODES.find((option) => option === env.RETENTION_MODE?.trim()) ?? null;
  if (mode === 'off') return { mode, days: null, invalid: [] };

  const invalid: string[] = mode === null ? ['RETENTION_MODE'] : [];
  const days: Partial<RetentionDays> = {};
  for (const period of Object.keys(PERIOD_VARIABLES) as RetentionPeriod[]) {
    const parsed = parseDays(env[PERIOD_VARIABLES[period]], MIN_RETENTION_DAYS[period]);
    if (parsed === undefined) invalid.push(PERIOD_VARIABLES[period]);
    else days[period] = parsed;
  }
  return { mode, days: invalid.length === 0 ? (days as RetentionDays) : null, invalid };
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** Data limite de cada prazo: o que for anterior a ela está vencido */
export function cutoffsFor(days: RetentionDays, now: Date): RetentionCutoffs {
  return {
    conversations: daysBefore(now, days.conversations),
    gaps: daysBefore(now, days.gaps),
    alerts: daysBefore(now, days.alerts),
    attempts: daysBefore(now, days.attempts),
    llmUsage: daysBefore(now, days.llmUsage),
  };
}

/** Segunda barreira, conferida por quem exclui: a data limite nunca pode ser mais recente que o prazo mínimo */
export function assertSafeCutoff(period: RetentionPeriod, cutoff: Date, now = new Date()) {
  // Data inválida também para aqui: a comparação com NaN é falsa
  if (!(cutoff.getTime() <= daysBefore(now, MIN_RETENTION_DAYS[period]).getTime())) {
    throw new RangeError('unsafe retention cutoff');
  }
}

/** Conversa vencida não pode ser retomada, mesmo antes de ser excluída. Só no modo delete: a simulação não muda nada */
export function isConversationExpired(policy: RetentionPolicy, lastMessageAt: Date, now = new Date()): boolean {
  if (policy.mode !== 'delete' || !policy.days) return false;
  return lastMessageAt < cutoffsFor(policy.days, now).conversations;
}
