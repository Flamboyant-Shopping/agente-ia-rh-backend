import { errorLabel } from '../database/error-label.js';
import { periodOf, RETENTION_TABLES, type RetentionRepository, type RetentionTable } from '../database/retention.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import { forgetExpiredAttempts } from '../pipeline/employee-control.js';
import { forgetExpiredRecords } from '../pipeline/records.js';
import { activeSessionIds, clearExpired } from '../pipeline/sessions.js';
import type { StateStorage } from '../storage/storage.js';
import { cutoffsFor, type RetentionCutoffs, type RetentionDays, type RetentionMode, type RetentionPolicy } from './policy.js';

// Exclusão por prazo, uma vez por dia. Não tem agendador próprio: a verificação do banco, a cada 30 segundos, chama
// tick(). Assim, se a API estava desligada ou o banco fora do ar no horário, ela roda assim que os dois voltarem.
// Repetir no mesmo dia (reinício) não tem efeito: a conta parte das datas dos registros.

/** Hora de Brasília a partir da qual roda. O backup do servidor roda às 2h (scripts/backup.sh) */
export const RETENTION_HOUR = 3;
export const BATCH_SIZE = 500;
/** Pausa entre os lotes, para o atendimento usar o banco */
export const BATCH_PAUSE_MS = 200;
/** Espera depois de uma falha */
export const RETRY_DELAY_MS = 30 * 60 * 1000;

const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' });

/** Formato do log do Fastify (pino): campos e mensagem */
export interface RetentionLogger {
  info(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface RetentionJobOptions {
  policy: RetentionPolicy;
  /** undefined com o banco fora do ar */
  repository: () => RetentionRepository | undefined;
  /** Antes de juntar o arquivo de estado com o banco, tentativas antigas do arquivo voltariam para ele */
  isStateReconciled: () => boolean;
  storage?: StateStorage;
  logger: RetentionLogger;
}

/** Situação para o /api/health, sem quantidades nem dados de colaborador */
export interface RetentionStatus {
  mode: RetentionMode | null;
  /** Desde a subida da API; inclui a simulação */
  lastCompletedAt: string | null;
  lastRunFailed: boolean;
  configInvalid: boolean;
}

type RetentionCounts = Record<RetentionTable | 'clearedContexts', number>;

class DatabaseUnavailableError extends Error {
  override name = 'DatabaseUnavailableError';
}

export class RetentionJob {
  private lastCompletedAt: Date | undefined;
  private lastRunFailed = false;
  /** Dia em Brasília da última execução concluída */
  private lastCompletedDay: string | undefined;
  private retryAt = 0;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly options: RetentionJobOptions) {}

  status(): RetentionStatus {
    const { mode, invalid } = this.options.policy;
    return {
      mode,
      lastCompletedAt: this.lastCompletedAt?.toISOString() ?? null,
      lastRunFailed: this.lastRunFailed,
      configInvalid: invalid.length > 0,
    };
  }

  /** Registra a configuração uma vez, na subida */
  logConfiguration() {
    const { policy, logger } = this.options;
    if (policy.invalid.length > 0) {
      logger.error(
        { variables: policy.invalid },
        '[retention] missing or invalid configuration: nothing will be deleted until it is fixed',
      );
    } else logger.info({ mode: policy.mode, ...(policy.days && { days: policy.days }) }, '[retention] configuration loaded');
  }

  /** Roda se for a hora e ainda não tiver rodado hoje. Nunca rejeita */
  tick(): Promise<void> {
    const { days } = this.options.policy;
    if (this.running) return this.running;
    if (!days || !this.isDue(new Date())) return Promise.resolve();
    this.running = this.run(days).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /** Para no fim do lote em andamento (encerramento) */
  async stop() {
    this.stopped = true;
    await this.running;
  }

  private isDue(now: Date): boolean {
    return (
      !this.stopped &&
      now.getTime() >= this.retryAt &&
      Number(hourFormat.format(now)) >= RETENTION_HOUR &&
      this.lastCompletedDay !== dayInSaoPaulo(now) &&
      this.options.isStateReconciled()
    );
  }

  private async run(days: RetentionDays) {
    const { policy, logger } = this.options;
    const { mode } = policy;
    const startedAt = new Date();
    const cutoffs = cutoffsFor(days, startedAt);
    const counts: RetentionCounts = {
      attempts: 0,
      gaps: 0,
      alerts: 0,
      llmUsage: 0,
      clearedContexts: 0,
      messages: 0,
      conversations: 0,
    };
    const fields = () => ({ mode, ...counts, durationMs: Date.now() - startedAt.getTime() });
    try {
      if (mode === 'delete') await this.deleteExpired(cutoffs, counts);
      else await this.countExpired(cutoffs, counts);
      // Interrompida pelo encerramento: a próxima subida continua
      if (this.stopped) return;
      this.lastCompletedAt = new Date();
      this.lastCompletedDay = dayInSaoPaulo(startedAt);
      this.lastRunFailed = false;
      logger.info(fields(), '[retention] finished');
    } catch (error) {
      this.lastRunFailed = true;
      this.retryAt = Date.now() + RETRY_DELAY_MS;
      // Só o tipo e o código: a mensagem do erro pode ter o texto da conversa
      logger.error({ ...fields(), reason: errorLabel(error) }, '[retention] failed: it will be retried in 30 minutes');
    }
  }

  private repository(): RetentionRepository {
    const repository = this.options.repository();
    if (!repository) throw new DatabaseUnavailableError();
    return repository;
  }

  private async countExpired(cutoffs: RetentionCutoffs, counts: RetentionCounts) {
    const active = activeSessionIds(Date.now());
    for (const table of RETENTION_TABLES) {
      counts[table] = await this.repository().count(table, cutoffs[periodOf(table)], active);
    }
    counts.clearedContexts = await this.repository().countContexts(cutoffs.conversations, active);
  }

  private async deleteExpired(cutoffs: RetentionCutoffs, counts: RetentionCounts) {
    // Primeiro a memória e o arquivo de estado: a partir deles, uma tentativa vencida voltaria para o banco
    clearExpired(Date.now());
    forgetExpiredAttempts(cutoffs.attempts);
    forgetExpiredRecords(cutoffs);
    await this.options.storage?.removeCorruptedCopy?.(cutoffs.attempts);

    for (const table of RETENTION_TABLES) {
      // O contexto sai antes das mensagens: são elas que mostram quais conversas têm texto vencido
      if (table === 'messages') await this.clearContexts(cutoffs.conversations, counts);
      const cutoff = cutoffs[periodOf(table)];
      let deleted: number;
      do {
        if (this.stopped) return;
        deleted = await this.repository().deleteBatch(table, cutoff, activeSessionIds(Date.now()), BATCH_SIZE);
        counts[table] += deleted;
        if (deleted === BATCH_SIZE) await this.pause();
      } while (deleted === BATCH_SIZE);
    }
  }

  private async clearContexts(cutoff: Date, counts: RetentionCounts) {
    let afterId: string | undefined;
    do {
      if (this.stopped) return;
      const batch = await this.repository().clearContexts(cutoff, activeSessionIds(Date.now()), BATCH_SIZE, afterId);
      counts.clearedContexts += batch.cleared;
      afterId = batch.lastId;
      if (afterId !== undefined) await this.pause();
    } while (afterId !== undefined);
  }

  private pause(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
  }
}

let current: RetentionJob | undefined;

/** Define a rotina da API; undefined quando não há banco */
export function setRetentionJob(job: RetentionJob | undefined) {
  current = job;
}

/** Sem banco não há o que excluir: aparece como desligada */
export function retentionStatus(): RetentionStatus {
  return current?.status() ?? { mode: 'off', lastCompletedAt: null, lastRunFailed: false, configInvalid: false };
}
