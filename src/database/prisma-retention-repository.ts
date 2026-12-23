import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { assertSafeCutoff } from '../retention/policy.js';
import { withoutContext } from './conversation.js';
import { periodOf, type RetentionRepository, type RetentionTable } from './retention.js';

// Exclusão por prazo no PostgreSQL. A contagem da simulação usa os mesmos filtros da exclusão

const expiredRecords = (cutoff: Date) => ({ createdAt: { lt: cutoff } });

/** Um bloqueio ainda ativo nunca sai */
const expiredAttempts = (cutoff: Date): Prisma.IdentificationAttemptsWhereInput => ({
  updatedAt: { lt: cutoff },
  OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
});

const expiredMessages = (cutoff: Date, activeIds: string[]): Prisma.MessageWhereInput => ({
  createdAt: { lt: cutoff },
  conversationId: { notIn: activeIds },
});

/** As mensagens saem antes. Uma mensagem recente segura a conversa, que o banco se recusaria a apagar */
const expiredConversations = (cutoff: Date, activeIds: string[]): Prisma.ConversationWhereInput => ({
  lastMessageAt: { lt: cutoff },
  id: { notIn: activeIds },
  messages: { none: { createdAt: { gte: cutoff } } },
});

const expiredContexts = (cutoff: Date, activeIds: string[]): Prisma.ConversationWhereInput => ({
  lastMessageAt: { gte: cutoff },
  id: { notIn: activeIds },
  messages: { some: { createdAt: { lt: cutoff } } },
});

export class PrismaRetentionRepository implements RetentionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async count(table: RetentionTable, cutoff: Date, activeIds: string[]): Promise<number> {
    switch (table) {
      case 'attempts':
        return this.prisma.identificationAttempts.count({ where: expiredAttempts(cutoff) });
      case 'gaps':
        return this.prisma.gap.count({ where: expiredRecords(cutoff) });
      case 'alerts':
        return this.prisma.alert.count({ where: expiredRecords(cutoff) });
      case 'llmUsage':
        return this.prisma.llmUsage.count({ where: expiredRecords(cutoff) });
      case 'messages':
        return this.prisma.message.count({ where: expiredMessages(cutoff, activeIds) });
      case 'conversations':
        return this.prisma.conversation.count({ where: expiredConversations(cutoff, activeIds) });
    }
  }

  async deleteBatch(table: RetentionTable, cutoff: Date, activeIds: string[], limit: number): Promise<number> {
    assertSafeCutoff(periodOf(table), cutoff);
    return (await this.deleteExpired(table, cutoff, activeIds, limit)).count;
  }

  private deleteExpired(table: RetentionTable, cutoff: Date, activeIds: string[], limit: number) {
    switch (table) {
      case 'attempts':
        return this.prisma.identificationAttempts.deleteMany({ where: expiredAttempts(cutoff), limit });
      case 'gaps':
        return this.prisma.gap.deleteMany({ where: expiredRecords(cutoff), limit });
      case 'alerts':
        return this.prisma.alert.deleteMany({ where: expiredRecords(cutoff), limit });
      case 'llmUsage':
        return this.prisma.llmUsage.deleteMany({ where: expiredRecords(cutoff), limit });
      case 'messages':
        return this.prisma.message.deleteMany({ where: expiredMessages(cutoff, activeIds), limit });
      case 'conversations':
        return this.prisma.conversation.deleteMany({ where: expiredConversations(cutoff, activeIds), limit });
    }
  }

  countContexts(cutoff: Date, activeIds: string[]): Promise<number> {
    return this.prisma.conversation.count({ where: expiredContexts(cutoff, activeIds) });
  }

  async clearContexts(cutoff: Date, activeIds: string[], limit: number, afterId?: string) {
    assertSafeCutoff('conversations', cutoff);
    const rows = await this.prisma.conversation.findMany({
      select: { id: true, state: true, lastMessageAt: true },
      where: { AND: [expiredContexts(cutoff, activeIds), afterId === undefined ? {} : { id: { gt: afterId } }] },
      orderBy: { id: 'asc' },
      take: limit,
    });
    let cleared = 0;
    for (const { id, state, lastMessageAt } of rows) {
      // Se a conversa voltou a ser usada depois da leitura, o estado novo não pode ser sobrescrito
      const { count } = await this.prisma.conversation.updateMany({
        where: { id, lastMessageAt },
        data: { summary: null, state: withoutContext(state) as Prisma.InputJsonObject },
      });
      cleared += count;
    }
    return { cleared, lastId: rows.length === limit ? rows.at(-1)?.id : undefined };
  }
}
