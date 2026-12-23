import type { PrismaClient } from '../generated/prisma/client.js';
import type { AlertRow, RecordsRepository, StoredGap, StoredIdentificationAttempts } from './records.js';

/** Coluna do tipo date: o Prisma usa só a data em UTC */
export const toDateColumn = (day: string) => new Date(`${day}T00:00:00.000Z`);

// Lacunas, alertas, tentativas e gasto no PostgreSQL. As linhas de cada conversa são gravadas junto com ela, em
// prisma-conversation-repository.ts

export class PrismaRecordsRepository implements RecordsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async recentGaps(limit: number): Promise<StoredGap[]> {
    return this.prisma.gap.findMany({
      select: { id: true, employeeId: true, question: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async recentAlerts(limit: number): Promise<AlertRow[]> {
    const rows = await this.prisma.alert.findMany({
      select: { id: true, employeeId: true, type: true, createdAt: true, message: { select: { text: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(({ message, ...alert }) => ({ ...alert, text: message?.text ?? null }));
  }

  async spentBefore(day: string, before: Date): Promise<number> {
    const { _sum } = await this.prisma.llmUsage.aggregate({
      _sum: { costUsd: true },
      where: { day: toDateColumn(day), createdAt: { lt: before } },
    });
    return Number(_sum.costUsd ?? 0);
  }

  async identificationAttempts(): Promise<StoredIdentificationAttempts[]> {
    return this.prisma.identificationAttempts.findMany();
  }

  async saveIdentificationAttempts(rows: StoredIdentificationAttempts[]): Promise<void> {
    await this.prisma.$transaction(
      rows.map(({ employeeId, ...current }) =>
        this.prisma.identificationAttempts.upsert({
          where: { employeeId },
          create: { employeeId, ...current },
          update: current,
        }),
      ),
    );
  }
}
