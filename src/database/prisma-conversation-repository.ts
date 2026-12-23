import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { ConversationRepository, ConversationRow, StoredConversation, StoredMessage } from './conversation.js';

// Conversas e mensagens no PostgreSQL

export class PrismaConversationRepository implements ConversationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(conversation: StoredConversation, messages: StoredMessage[]): Promise<void> {
    const { id, employeeId, channel, createdAt, status, summary, lastMessageAt } = conversation;
    const current = { status, summary, lastMessageAt, state: conversation.state as Prisma.InputJsonObject };
    await this.prisma.$transaction([
      this.prisma.conversation.upsert({
        where: { id },
        create: { id, employeeId, channel, createdAt, ...current },
        update: current,
      }),
      this.prisma.message.createMany({
        data: messages.map((message) => ({ ...message, conversationId: id })),
        skipDuplicates: true,
      }),
    ]);
  }

  async close(conversationId: string): Promise<void> {
    await this.prisma.conversation.updateMany({ where: { id: conversationId }, data: { status: 'closed' } });
  }

  async findOpen(conversationId: string, employeeId?: string): Promise<ConversationRow | undefined> {
    const row = await this.prisma.conversation.findFirst({
      where: { id: conversationId, status: { not: 'closed' }, ...(employeeId !== undefined && { employeeId }) },
    });
    return row ?? undefined;
  }
}
