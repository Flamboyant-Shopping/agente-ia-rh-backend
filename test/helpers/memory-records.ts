import type { RecordsRepository, StoredIdentificationAttempts } from '../../src/database/records.js';
import { MemoryConversationRepository } from './memory-conversations.js';

// Leituras dos registros sobre as tabelas em memória, com o mesmo comportamento do PrismaRecordsRepository

const newestFirst = <T extends { createdAt: Date }>(rows: T[]) =>
  [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

export class MemoryRecordsRepository implements RecordsRepository {
  readonly attempts = new Map<string, StoredIdentificationAttempts>();
  /** Com um erro aqui, toda leitura e gravação falha com ele */
  error?: Error;

  constructor(readonly tables = new MemoryConversationRepository()) {}

  async recentGaps(limit: number) {
    if (this.error) throw this.error;
    return structuredClone(newestFirst(this.tables.gaps).slice(0, limit));
  }

  async recentAlerts(limit: number) {
    if (this.error) throw this.error;
    return newestFirst(this.tables.alerts)
      .slice(0, limit)
      .map(({ id, employeeId, type, createdAt, messageId }) => ({
        id,
        employeeId,
        type,
        createdAt,
        text: this.tables.messages.find((message) => message.id === messageId)?.text ?? null,
      }));
  }

  async spentBefore(day: string, before: Date) {
    if (this.error) throw this.error;
    return this.tables.llmUsage
      .filter((usage) => usage.day === day && usage.createdAt < before)
      .reduce((total, { costUsd }) => total + costUsd, 0);
  }

  async identificationAttempts() {
    if (this.error) throw this.error;
    return structuredClone([...this.attempts.values()]);
  }

  async saveIdentificationAttempts(rows: StoredIdentificationAttempts[]) {
    if (this.error) throw this.error;
    for (const row of rows) this.attempts.set(row.employeeId, structuredClone(row));
  }
}
