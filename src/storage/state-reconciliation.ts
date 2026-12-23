import { errorLabel } from '../database/error-label.js';
import type { RecordsRepository } from '../database/records.js';
import type { DailyBudget } from '../pipeline/budget.js';
import { markAttemptsSynced, mergeEmployeeControl, unsyncedAttempts } from '../pipeline/employee-control.js';
import { MAX_RECORDS, restoreRecords } from '../pipeline/records.js';

// Liga ao banco o que a API mantém em memória. No primeiro contato com o banco, junta o que está nele com o que veio
// do arquivo; depois, só grava as mudanças das tentativas e bloqueios. O gasto é gravado junto com cada conversa.
// Falha aqui nunca chega ao atendimento: a memória e o arquivo continuam valendo, e a próxima verificação tenta de novo.

/** O que a conciliação usa da conexão com o banco */
export interface RecordsDatabase {
  whenChecked(): Promise<void>;
  availableClient(): { records: RecordsRepository } | undefined;
}

interface ReconciliationLogger {
  info(message: string): void;
  warn(message: string): void;
}

export class StateReconciliation {
  private readonly startedAt = new Date();
  private reconciled = false;
  /** Já avisou desta sequência de falhas */
  private failed = false;
  private running: Promise<void> | undefined;

  constructor(
    private readonly database: RecordsDatabase,
    private readonly budget: DailyBudget,
    private readonly logger: ReconciliationLogger,
  ) {}

  /** O arquivo já foi juntado com o banco nesta execução */
  isReconciled(): boolean {
    return this.reconciled;
  }

  /** Concilia, se ainda não conciliou, e grava as tentativas pendentes. Nunca rejeita */
  sync(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /** Espera a gravação em andamento e faz a última tentativa (encerramento) */
  async waitForWrites() {
    await this.running;
    await this.sync();
  }

  private async run() {
    // Logo depois da subida, a conexão pode estar em andamento
    await this.database.whenChecked();
    const records = this.database.availableClient()?.records;
    if (!records) return;
    try {
      if (!this.reconciled) await this.reconcile(records);
      for (let changes = unsyncedAttempts(); changes.length > 0; changes = unsyncedAttempts()) {
        await records.saveIdentificationAttempts(changes);
        markAttemptsSynced(changes);
      }
      this.failed = false;
    } catch (error) {
      if (!this.failed) {
        this.logger.warn(`[state] failed to sync with the database: it will be retried. Reason: ${errorLabel(error)}`);
      }
      this.failed = true;
    }
  }

  private async reconcile(records: RecordsRepository) {
    const day = this.budget.today();
    const [spentUsd, attempts, alerts, gaps] = await Promise.all([
      // Só o que veio antes desta execução: o gasto dela já está na memória e pode já ter chegado ao banco
      records.spentBefore(day, this.startedAt),
      records.identificationAttempts(),
      records.recentAlerts(MAX_RECORDS),
      records.recentGaps(MAX_RECORDS),
    ]);
    const wasSuspended = this.budget.isSuspended();
    // Se o arquivo tinha um total maior, ele vale no limite. A diferença não vira linha no banco
    this.budget.reconcile({ dia: day, gastoUsd: spentUsd });
    mergeEmployeeControl(attempts);
    restoreRecords(alerts, gaps);
    this.reconciled = true;
    if (wasSuspended) this.logger.info('[state] daily spend and lockouts restored from the database: Claude is available again');
  }
}
