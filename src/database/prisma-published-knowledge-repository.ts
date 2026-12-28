import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { PublishedItem, PublishedKnowledgeRepository, PublishedVersion, StoredEmbedding } from './knowledge.js';
import { toApprovedVersion } from './prisma-knowledge-repository.js';

// Leitura da base pela API. As tabelas dos vetores usam SQL: o Prisma não conhece o tipo vector.

const BASE_ORDER: Prisma.KnowledgeItemVersionOrderByWithRelationInput[] = [
  { item: { position: 'asc' } },
  { itemId: 'asc' },
];

const toDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

const toVectorText = (vector: number[]) => `[${vector.join(',')}]`;

/** O pgvector guarda números de 32 bits e escreve o decimal mais curto: o fround devolve exatamente o valor do modelo */
const parseVector = (text: string) => (JSON.parse(text) as number[]).map(Math.fround);

export class PrismaPublishedKnowledgeRepository implements PublishedKnowledgeRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findPublishedVersions(): Promise<PublishedVersion[]> {
    const rows = await this.prisma.knowledgeItemVersion.findMany({
      where: { status: 'approved' },
      select: { id: true, itemId: true, validUntil: true },
      orderBy: BASE_ORDER,
    });
    return rows.map(({ id, itemId, validUntil }) => ({ id: itemId, versionId: id, validUntil: toDay(validUntil) }));
  }

  async findPublishedItems(): Promise<PublishedItem[]> {
    // As versões e as variações vêm de consultas separadas: as duas enxergam o mesmo momento
    const rows = await this.prisma.$transaction(
      (client) =>
        client.knowledgeItemVersion.findMany({
          where: { status: 'approved' },
          include: { variations: { orderBy: { position: 'asc' } } },
          orderBy: BASE_ORDER,
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    return rows.map((row) => {
      const { id: versionId, contentHash, content } = toApprovedVersion(row);
      return { id: row.itemId, versionId, validUntil: toDay(row.validUntil), contentHash, content };
    });
  }

  async findEmbeddingModels(name: string, probeText: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; vector: string }[]>`
      SELECT "id"::text AS "id", "probe_vector"::text AS "vector"
      FROM "embedding_models"
      WHERE "name" = ${name} AND "probe_text" = ${probeText}
      ORDER BY "created_at" DESC`;
    return rows.map(({ id, vector }) => ({ id, vector: parseVector(vector) }));
  }

  async saveEmbeddingModel(name: string, probeText: string, vector: number[]): Promise<string> {
    const id = randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO "embedding_models" ("id", "name", "probe_text", "probe_vector", "created_at")
      VALUES (${id}::uuid, ${name}, ${probeText}, ${toVectorText(vector)}::vector, now())`;
    return id;
  }

  async findEmbeddings(modelId: string): Promise<StoredEmbedding[]> {
    const rows = await this.prisma.$queryRaw<{ versionId: string; position: number; vector: string }[]>`
      SELECT e."version_id"::text AS "versionId", e."position" AS "position", e."embedding"::text AS "vector"
      FROM "knowledge_embeddings" e
      JOIN "knowledge_item_versions" v ON v."id" = e."version_id"
      WHERE e."model_id" = ${modelId}::uuid AND v."status" = 'approved'`;
    return rows.map(({ versionId, position, vector }) => ({ versionId, position, vector: parseVector(vector) }));
  }

  async saveEmbeddings(modelId: string, embeddings: StoredEmbedding[]): Promise<void> {
    // Um comando só: todos entram ou nenhum
    const rows = JSON.stringify(
      embeddings.map(({ versionId, position, vector }) => ({ version_id: versionId, position, embedding: toVectorText(vector) })),
    );
    await this.prisma.$executeRaw`
      INSERT INTO "knowledge_embeddings" ("model_id", "version_id", "position", "embedding", "created_at")
      SELECT ${modelId}::uuid, r."version_id", r."position", r."embedding"::vector, now()
      FROM jsonb_to_recordset(${rows}::jsonb) AS r("version_id" uuid, "position" integer, "embedding" text)
      ON CONFLICT DO NOTHING`;
  }
}
