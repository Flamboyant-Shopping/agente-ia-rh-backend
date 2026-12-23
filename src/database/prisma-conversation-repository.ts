import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { ConversationRepository, ConversationRow, StoredConversation, StoredMessage } from './conversation.js';
import { toDateColumn } from './prisma-records-repository.js';
import { noRecords, type ConversationRecords } from './records.js';

// Conversas, mensagens e os registros de cada conversa no PostgreSQL

export class PrismaConversationRepository implements ConversationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(
    conversation: StoredConversation,
    messages: StoredMessage[],
    { gaps, alerts, llmUsage }: ConversationRecords = noRecords(),
  ): Promise<void> {
    const { id, employeeId, channel, createdAt, status, summary, lastMessageAt } = conversation;
    const current = { status, summary, lastMessageAt, state: conversation.state as Prisma.InputJsonObject };
    const operations: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.conversation.upsert({
        where: { id },
        create: { id, employeeId, channel, createdAt, ...current },
        update: current,
      }),
      this.prisma.message.createMany({
        data: messages.map((message) => ({ ...message, conversationId: id })),
        skipDuplicates: true,
      }),
    ];
    // Depois da conversa e das mensagens, por causa das ligações
    if (gaps.length > 0) {
      operations.push(
        this.prisma.gap.createMany({ data: gaps.map((gap) => ({ ...gap, conversationId: id })), skipDuplicates: true }),
      );
    }
    if (alerts.length > 0) {
      operations.push(
        this.prisma.alert.createMany({
          data: alerts.map((alert) => ({ ...alert, conversationId: id })),
          skipDuplicates: true,
        }),
      );
    }
    if (llmUsage.length > 0) {
      operations.push(
        this.prisma.llmUsage.createMany({
          data: llmUsage.map((usage) => ({ ...usage, day: toDateColumn(usage.day), conversationId: id })),
          skipDuplicates: true,
        }),
      );
    }
    await this.prisma.$transaction(operations);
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
