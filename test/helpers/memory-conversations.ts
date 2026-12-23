import type {
  ConversationRepository,
  ConversationRow,
  StoredConversation,
  StoredMessage,
} from '../../src/database/conversation.js';
import {
  noRecords,
  type ConversationRecords,
  type StoredAlert,
  type StoredGap,
  type StoredLlmUsage,
} from '../../src/database/records.js';

// Tabelas de conversas em memória, com o mesmo comportamento do PrismaConversationRepository.
// Guarda cópias, como o banco: mudar a sessão depois de gravar não muda o que está aqui.

type Row<T> = T & { conversationId: string };

/** Inclui só os ids novos, como o skipDuplicates do Prisma */
function insertNew<T extends { id: string }>(table: Row<T>[], rows: T[], conversationId: string) {
  for (const row of rows) {
    if (table.some(({ id }) => id === row.id)) continue;
    table.push({ ...structuredClone(row), conversationId });
  }
}

export class MemoryConversationRepository implements ConversationRepository {
  readonly conversations = new Map<string, ConversationRow>();
  readonly messages: Row<StoredMessage>[] = [];
  readonly gaps: Row<StoredGap>[] = [];
  readonly alerts: Row<StoredAlert>[] = [];
  readonly llmUsage: Row<StoredLlmUsage>[] = [];
  /** Com um erro aqui, toda gravação falha com ele */
  saveError?: Error;

  async save(conversation: StoredConversation, messages: StoredMessage[], records: ConversationRecords = noRecords()) {
    if (this.saveError) throw this.saveError;
    // A ligação do banco recusaria um alerta de mensagem que não existe
    const known = new Set([...this.messages, ...messages].map(({ id }) => id));
    if (records.alerts.some(({ messageId }) => messageId !== null && !known.has(messageId))) {
      throw new Error('alerts_message_id_fkey');
    }
    this.conversations.set(conversation.id, structuredClone(conversation));
    insertNew(this.messages, messages, conversation.id);
    insertNew(this.gaps, records.gaps, conversation.id);
    insertNew(this.alerts, records.alerts, conversation.id);
    insertNew(this.llmUsage, records.llmUsage, conversation.id);
  }

  async close(conversationId: string) {
    if (this.saveError) throw this.saveError;
    const conversation = this.conversations.get(conversationId);
    if (conversation) conversation.status = 'closed';
  }

  async findOpen(conversationId: string, employeeId?: string) {
    const row = this.conversations.get(conversationId);
    if (!row || row.status === 'closed') return undefined;
    if (employeeId !== undefined && row.employeeId !== employeeId) return undefined;
    return structuredClone(row);
  }

  /** Mensagens de uma conversa, na ordem dos horários */
  messagesOf(conversationId: string) {
    return this.messages
      .filter((message) => message.conversationId === conversationId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
}
