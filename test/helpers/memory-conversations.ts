import type {
  ConversationRepository,
  ConversationRow,
  StoredConversation,
  StoredMessage,
} from '../../src/database/conversation.js';

// Tabelas de conversas em memória, com o mesmo comportamento do PrismaConversationRepository.
// Guarda cópias, como o banco: mudar a sessão depois de gravar não muda o que está aqui.

export class MemoryConversationRepository implements ConversationRepository {
  readonly conversations = new Map<string, ConversationRow>();
  readonly messages: (StoredMessage & { conversationId: string })[] = [];
  /** Com um erro aqui, toda gravação falha com ele */
  saveError?: Error;

  async save(conversation: StoredConversation, messages: StoredMessage[]) {
    if (this.saveError) throw this.saveError;
    this.conversations.set(conversation.id, structuredClone(conversation));
    for (const message of messages) {
      if (this.messages.some(({ id }) => id === message.id)) continue;
      this.messages.push({ ...structuredClone(message), conversationId: conversation.id });
    }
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
