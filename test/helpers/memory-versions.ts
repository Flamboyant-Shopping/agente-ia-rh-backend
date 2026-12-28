import { randomUUID } from 'node:crypto';
import { knowledgeItems } from '../../src/data/loader.js';
import {
  LoadInProgressError,
  type KnowledgeVersionRepository,
  type PublishedItem,
  type StoredVersion,
  type VersionChange,
  type VersionedItem,
} from '../../src/database/knowledge.js';
import { contentHash, toVersionContent, type VersionContent } from '../../src/knowledge/version-content.js';

function newVersion(content: VersionContent, changes: Partial<StoredVersion>): StoredVersion {
  return {
    id: randomUUID(),
    version: 1,
    status: 'draft',
    source: 'manual',
    contentHash: contentHash(content),
    approvedBy: null,
    approvedAt: null,
    content: structuredClone(content),
    validUntil: null,
    createdAt: new Date(),
    writtenBy: null,
    limitOverrideReason: null,
    inactivatedAt: null,
    inactivatedBy: null,
    inactivationReason: null,
    inactivationOverrideReason: null,
    previewSkipReason: null,
    ...changes,
  };
}

/** Itens e versões em memória, como ficam depois da carga do base.json, com as travas do banco */
export class MemoryVersionRepository implements KnowledgeVersionRepository {
  items: VersionedItem[] = knowledgeItems.map((item, position) => ({
    id: item.id,
    position,
    versions: [
      newVersion(toVersionContent(item), {
        id: `${item.id}-v1`,
        status: 'approved',
        source: 'base_json',
        approvedBy: 'carga inicial do base.json',
        approvedAt: new Date(),
      }),
    ],
  }));
  /** Outra gravação está em andamento */
  locked = false;
  /** Quantas gravações terminaram */
  writes = 0;
  /** Roda dentro da transação, antes da decisão: o que outra pessoa gravou durante a prévia */
  beforeDecision?: () => void;

  async findVersions() {
    return structuredClone(this.items);
  }

  async changeVersions(decide: (stored: VersionedItem[]) => VersionChange) {
    if (this.locked) throw new LoadInProgressError('Outra gravação da base está em andamento.');
    this.beforeDecision?.();
    const next = structuredClone(this.items);
    this.apply(next, decide(structuredClone(this.items)));
    this.items = next.sort((a, b) => a.position - b.position);
    this.writes++;
  }

  private apply(items: VersionedItem[], change: VersionChange) {
    const now = new Date();
    let item = items.find(({ id }) => id === change.itemId);
    if (!item) {
      if (change.action !== 'save-draft' || change.position === undefined) throw new Error('item inexistente');
      item = { id: change.itemId, position: change.position, versions: [] };
      items.push(item);
    }
    const { versions } = item;
    const find = (id: string, status: StoredVersion['status']) => {
      const version = versions.find((candidate) => candidate.id === id && candidate.status === status);
      if (!version) throw new Error('a versão não está mais na situação esperada');
      return version;
    };
    if (change.action === 'save-draft') {
      if (change.replacedDraftId) versions.splice(versions.indexOf(find(change.replacedDraftId, 'draft')), 1);
      if (versions.some(({ version }) => version === change.version)) throw new Error('número de versão repetido');
      versions.unshift(newVersion(change.content, { version: change.version, validUntil: change.validUntil }));
    } else if (change.action === 'approve') {
      const { draftId, replacedVersionId, writtenBy, approvedBy, limitOverrideReason } = change;
      if (replacedVersionId) Object.assign(find(replacedVersionId, 'approved'), { status: 'inactive', inactivatedAt: now });
      if (versions.some(({ status }) => status === 'approved')) throw new Error('duas versões aprovadas');
      Object.assign(find(draftId, 'draft'), { status: 'approved', writtenBy, approvedBy, approvedAt: now, limitOverrideReason });
    } else if (change.action === 'discard-draft') {
      versions.splice(versions.indexOf(find(change.draftId, 'draft')), 1);
      if (change.removesItem) {
        if (versions.length > 0) throw new Error('o item ainda tem versões');
        items.splice(items.indexOf(item), 1);
      }
    } else {
      const { versionId, inactivatedBy, reason, limitOverrideReason, previewSkipReason } = change;
      Object.assign(find(versionId, 'approved'), {
        status: 'inactive',
        inactivatedAt: now,
        inactivatedBy,
        inactivationReason: reason,
        inactivationOverrideReason: limitOverrideReason,
        previewSkipReason,
      });
    }
  }

  versionsOf(itemId: string): StoredVersion[] {
    return this.items.find(({ id }) => id === itemId)?.versions ?? [];
  }

  /** O que a API leria: só as aprovadas */
  publishedItems(): PublishedItem[] {
    return this.items.flatMap(({ id, versions }) =>
      versions
        .filter(({ status }) => status === 'approved')
        .map((version) => ({
          id,
          versionId: version.id,
          validUntil: version.validUntil,
          contentHash: version.contentHash,
          content: version.content,
        })),
    );
  }
}
