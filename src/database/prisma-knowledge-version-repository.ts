import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { KnowledgeVersionRepository, StoredVersion, VersionChange, VersionedItem } from './knowledge.js';
import {
  insertDraft,
  takeKnowledgeLock,
  toApprovedVersion,
  toDay,
  TRANSACTION_LIMITS,
  type VersionRow,
} from './prisma-knowledge-repository.js';

// Rascunhos, aprovação e histórico da base. Só os comandos usam. As regras (nomes, limites, item que pode mudar) ficam em
// src/knowledge/; aqui, cada gravação confere só se a linha ainda está na situação esperada.

function toStoredVersion(row: VersionRow): StoredVersion {
  return {
    ...toApprovedVersion(row),
    status: row.status,
    validUntil: toDay(row.validUntil),
    createdAt: row.createdAt,
    writtenBy: row.writtenBy,
    limitOverrideReason: row.limitOverrideReason,
    inactivatedAt: row.inactivatedAt,
    inactivatedBy: row.inactivatedBy,
    inactivationReason: row.inactivationReason,
    inactivationOverrideReason: row.inactivationOverrideReason,
    previewSkipReason: row.previewSkipReason,
  };
}

async function readVersions(client: Prisma.TransactionClient): Promise<VersionedItem[]> {
  const items = await client.knowledgeItem.findMany({
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: { versions: { orderBy: { version: 'desc' }, include: { variations: { orderBy: { position: 'asc' } } } } },
  });
  return items.map(({ id, position, versions }) => ({ id, position, versions: versions.map(toStoredVersion) }));
}

function assertChanged({ count }: { count: number }, itemId: string) {
  if (count !== 1) throw new Error(`O item ${itemId} mudou durante a gravação.`);
}

async function applyChange(client: Prisma.TransactionClient, change: VersionChange) {
  const now = new Date();
  const versions = client.knowledgeItemVersion;
  const { itemId } = change;
  switch (change.action) {
    case 'save-draft': {
      const { position, version, content, validUntil, replacedDraftId } = change;
      if (position !== undefined) await client.knowledgeItem.create({ data: { id: itemId, position, createdAt: now } });
      if (replacedDraftId !== undefined) {
        assertChanged(await versions.deleteMany({ where: { id: replacedDraftId, status: 'draft' } }), itemId);
      }
      await insertDraft(client, { itemId, version, content, source: 'manual', validUntil }, now);
      return;
    }
    case 'approve': {
      const { draftId, replacedVersionId, writtenBy, approvedBy, limitOverrideReason } = change;
      // A anterior sai antes: só uma pode estar aprovada
      if (replacedVersionId !== undefined) {
        const replaced = await versions.updateMany({
          where: { id: replacedVersionId, status: 'approved' },
          data: { status: 'inactive', inactivatedAt: now },
        });
        assertChanged(replaced, itemId);
      }
      const approved = await versions.updateMany({
        where: { id: draftId, status: 'draft' },
        data: { status: 'approved', writtenBy, approvedBy, approvedAt: now, limitOverrideReason },
      });
      assertChanged(approved, itemId);
      return;
    }
    case 'inactivate': {
      const { versionId, inactivatedBy, reason, limitOverrideReason, previewSkipReason } = change;
      const inactivated = await versions.updateMany({
        where: { id: versionId, status: 'approved' },
        data: {
          status: 'inactive',
          inactivatedAt: now,
          inactivatedBy,
          inactivationReason: reason,
          inactivationOverrideReason: limitOverrideReason,
          previewSkipReason,
        },
      });
      assertChanged(inactivated, itemId);
      return;
    }
    case 'discard-draft': {
      assertChanged(await versions.deleteMany({ where: { id: change.draftId, status: 'draft' } }), itemId);
      if (change.removesItem) {
        assertChanged(await client.knowledgeItem.deleteMany({ where: { id: itemId, versions: { none: {} } } }), itemId);
      }
    }
  }
}

export class PrismaKnowledgeVersionRepository implements KnowledgeVersionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findVersions(): Promise<VersionedItem[]> {
    // As consultas separadas dos itens, versões e variações enxergam o mesmo momento
    return this.prisma.$transaction((client) => readVersions(client), {
      ...TRANSACTION_LIMITS,
      isolationLevel: 'RepeatableRead',
    });
  }

  async changeVersions(decide: (stored: VersionedItem[]) => VersionChange): Promise<void> {
    await this.prisma.$transaction(async (client) => {
      await takeKnowledgeLock(client);
      await applyChange(client, decide(await readVersions(client)));
    }, TRANSACTION_LIMITS);
  }
}
