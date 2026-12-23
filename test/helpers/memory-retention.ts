import { withoutContext } from '../../src/database/conversation.js';
import { periodOf, type RetentionRepository, type RetentionTable } from '../../src/database/retention.js';
import { assertSafeCutoff } from '../../src/retention/policy.js';
import { MemoryRecordsRepository } from './memory-records.js';

// Exclusão por prazo sobre as tabelas em memória, com o mesmo comportamento do PrismaRetentionRepository e das ligações
// do banco: excluir uma mensagem ou conversa tira a ligação dos registros, e conversa com mensagens não sai.

export class MemoryRetentionRepository implements RetentionRepository {
  /** Tabelas na ordem em que foram chamadas; "contexts" é a limpeza do contexto */
  readonly calls: string[] = [];
  /** Com um erro aqui, a exclusão desta tabela falha com ele */
  failure?: { table: RetentionTable; error: Error };

  constructor(private readonly records: MemoryRecordsRepository) {}

  private get tables() {
    return this.records.tables;
  }

  private expiredIds(table: RetentionTable, cutoff: Date, activeIds: string[]): string[] {
    const { gaps, alerts, llmUsage, messages, conversations } = this.tables;
    switch (table) {
      case 'attempts':
        return [...this.records.attempts.values()]
          .filter(({ updatedAt, lockedUntil }) => updatedAt < cutoff && (!lockedUntil || lockedUntil < new Date()))
          .map(({ employeeId }) => employeeId);
      case 'gaps':
      case 'alerts':
      case 'llmUsage':
        return { gaps, alerts, llmUsage }[table].filter(({ createdAt }) => createdAt < cutoff).map(({ id }) => id);
      case 'messages':
        return messages
          .filter(({ createdAt, conversationId }) => createdAt < cutoff && !activeIds.includes(conversationId))
          .map(({ id }) => id);
      case 'conversations':
        return [...conversations.values()]
          .filter(({ id, lastMessageAt }) => lastMessageAt < cutoff && !activeIds.includes(id))
          .filter(({ id }) => !this.tables.messagesOf(id).some(({ createdAt }) => createdAt >= cutoff))
          .map(({ id }) => id);
    }
  }

  private expiredContextIds(cutoff: Date, activeIds: string[]): string[] {
    return [...this.tables.conversations.values()]
      .filter(({ id, lastMessageAt }) => lastMessageAt >= cutoff && !activeIds.includes(id))
      .filter(({ id }) => this.tables.messagesOf(id).some(({ createdAt }) => createdAt < cutoff))
      .map(({ id }) => id)
      .sort();
  }

  private remove(table: RetentionTable, id: string) {
    const { alerts, gaps, llmUsage, messages, conversations } = this.tables;
    if (table === 'attempts') this.records.attempts.delete(id);
    else if (table === 'conversations') {
      if (this.tables.messagesOf(id).length > 0) throw new Error('messages_conversation_id_fkey');
      conversations.delete(id);
      for (const row of [...alerts, ...gaps, ...llmUsage]) {
        if (row.conversationId === id) Object.assign(row, { conversationId: null });
      }
    } else {
      const rows: { id: string }[] = { alerts, gaps, llmUsage, messages }[table];
      rows.splice(
        rows.findIndex((row) => row.id === id),
        1,
      );
      if (table === 'messages') for (const alert of alerts) if (alert.messageId === id) alert.messageId = null;
    }
  }

  async count(table: RetentionTable, cutoff: Date, activeIds: string[]) {
    return this.expiredIds(table, cutoff, activeIds).length;
  }

  async deleteBatch(table: RetentionTable, cutoff: Date, activeIds: string[], limit: number) {
    assertSafeCutoff(periodOf(table), cutoff);
    this.calls.push(table);
    if (this.failure?.table === table) throw this.failure.error;
    const ids = this.expiredIds(table, cutoff, activeIds).slice(0, limit);
    for (const id of ids) this.remove(table, id);
    return ids.length;
  }

  async countContexts(cutoff: Date, activeIds: string[]) {
    return this.expiredContextIds(cutoff, activeIds).length;
  }

  async clearContexts(cutoff: Date, activeIds: string[], limit: number, afterId = '') {
    assertSafeCutoff('conversations', cutoff);
    this.calls.push('contexts');
    const ids = this.expiredContextIds(cutoff, activeIds)
      .filter((id) => id > afterId)
      .slice(0, limit);
    for (const id of ids) {
      const row = this.tables.conversations.get(id)!;
      row.summary = null;
      row.state = withoutContext(row.state);
    }
    return { cleared: ids.length, lastId: ids.length === limit ? ids.at(-1) : undefined };
  }
}
