import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { contentHash, storedAudienceSchema, type VersionContent } from '../knowledge/version-content.js';
import {
  KnowledgeFormatError,
  LoadInProgressError,
  type ApprovedVersion,
  type KnowledgeRepository,
  type KnowledgeSource,
  type LoadChanges,
  type NewVersion,
  type StoredKnowledgeItem,
} from './knowledge.js';
import { toDateColumn } from './prisma-records-repository.js';

/** Espera por uma conexão e duração máxima da gravação inteira */
export const TRANSACTION_LIMITS = { maxWait: 10_000, timeout: 60_000 };

/** AAAA-MM-DD de uma coluna de data */
export const toDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

export type VersionRow = Prisma.KnowledgeItemVersionGetPayload<{ include: { variations: true } }>;

export function toApprovedVersion(row: VersionRow): ApprovedVersion {
  const audience = storedAudienceSchema.safeParse(row.audience);
  if (!audience.success) throw new KnowledgeFormatError(`O público do item ${row.itemId} no banco está fora do formato.`);
  return {
    id: row.id,
    version: row.version,
    source: row.source,
    contentHash: row.contentHash,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    content: {
      area: row.area,
      topic: row.topic,
      mainQuestion: row.mainQuestion,
      variations: row.variations.map(({ text }) => text),
      approvedAnswer: row.approvedAnswer,
      audience: audience.data,
      sensitive: row.sensitive,
      reviewOwner: row.reviewOwner,
      reviewedOn: row.reviewedOn.toISOString().slice(0, 10),
      internalNote: row.internalNote,
    },
  };
}

/** Trava das gravações da base (número fixo). Sai sozinha no fim da transação, mesmo que o comando caia */
export async function takeKnowledgeLock(client: Prisma.TransactionClient) {
  const [lock] = await client.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(5400540) AS locked`;
  if (!lock?.locked) throw new LoadInProgressError('Outra gravação da base está em andamento.');
}

/** Grava o rascunho com as variações e devolve o id */
export async function insertDraft(
  client: Prisma.TransactionClient,
  draft: { itemId: string; version: number; content: VersionContent; source: KnowledgeSource; validUntil?: string | null },
  now: Date,
): Promise<string> {
  const { itemId, version, content, source, validUntil } = draft;
  const { variations, audience, reviewedOn, ...columns } = content;
  const id = randomUUID();
  await client.knowledgeItemVersion.create({
    data: {
      ...columns,
      id,
      itemId,
      version,
      status: 'draft',
      source,
      contentHash: contentHash(content),
      audience: audience as Prisma.InputJsonObject,
      reviewedOn: toDateColumn(reviewedOn),
      validUntil: validUntil ? toDateColumn(validUntil) : null,
      createdAt: now,
    },
  });
  if (variations.length > 0) {
    await client.knowledgeVariation.createMany({
      data: variations.map((text, position) => ({ versionId: id, position, text })),
    });
  }
  return id;
}

async function readItems(client: Prisma.TransactionClient): Promise<StoredKnowledgeItem[]> {
  const items = await client.knowledgeItem.findMany({
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: { versions: { orderBy: { version: 'desc' }, select: { version: true, source: true } } },
  });
  const rows = await client.knowledgeItemVersion.findMany({
    where: { status: 'approved' },
    include: { variations: { orderBy: { position: 'asc' } } },
  });
  const approved = new Map(rows.map((row) => [row.itemId, toApprovedVersion(row)]));
  return items.map(({ id, position, versions }) => ({
    id,
    position,
    latest: versions[0],
    approved: approved.get(id),
    changedOutsideLoad: versions.some(({ source }) => source !== 'base_json'),
  }));
}

async function saveVersion(client: Prisma.TransactionClient, newVersion: NewVersion, approvedBy: string, now: Date) {
  const { itemId, version, content, replacedVersionId } = newVersion;
  // Nasce como rascunho: o banco só aceita variações nele. A anterior sai antes, porque só uma pode estar aprovada
  const id = await insertDraft(client, { itemId, version, content, source: 'base_json' }, now);
  if (replacedVersionId !== undefined) {
    const { count } = await client.knowledgeItemVersion.updateMany({
      where: { id: replacedVersionId, status: 'approved' },
      data: { status: 'inactive', inactivatedAt: now },
    });
    if (count !== 1) throw new Error(`A versão aprovada do item ${itemId} mudou durante a carga.`);
  }
  await client.knowledgeItemVersion.update({
    where: { id },
    data: { status: 'approved', approvedBy, approvedAt: now },
  });
}

export class PrismaKnowledgeRepository implements KnowledgeRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findItems(): Promise<StoredKnowledgeItem[]> {
    return this.prisma.$transaction((client) => readItems(client), {
      ...TRANSACTION_LIMITS,
      // As duas leituras enxergam o mesmo momento, mesmo com uma carga em andamento
      isolationLevel: 'RepeatableRead',
    });
  }

  async saveVersions(approvedBy: string, decide: (stored: StoredKnowledgeItem[]) => LoadChanges): Promise<void> {
    await this.prisma.$transaction(async (client) => {
      await takeKnowledgeLock(client);
      const { positions, newVersions } = decide(await readItems(client));
      const now = new Date();
      for (const { id, position } of positions) {
        await client.knowledgeItem.upsert({
          where: { id },
          create: { id, position, createdAt: now },
          update: { position },
        });
      }
      for (const newVersion of newVersions) await saveVersion(client, newVersion, approvedBy, now);
    }, TRANSACTION_LIMITS);
  }
}
