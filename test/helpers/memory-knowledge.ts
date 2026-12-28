import { randomUUID } from 'node:crypto';
import type {
  KnowledgeRepository,
  KnowledgeSource,
  LoadChanges,
  StoredKnowledgeItem,
} from '../../src/database/knowledge.js';
import { contentHash, type VersionContent } from '../../src/knowledge/version-content.js';

export interface MemoryVersion {
  id: string;
  itemId: string;
  version: number;
  status: 'draft' | 'approved' | 'inactive';
  source: KnowledgeSource;
  contentHash: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  content: VersionContent;
}

/** Tabelas da base em memória, com as mesmas regras de transação e de uma só versão aprovada */
export class MemoryKnowledgeRepository implements KnowledgeRepository {
  versions: MemoryVersion[] = [];
  /** Lugar de cada item, por id */
  positions = new Map<string, number>();
  /** Falha ao gravar a versão deste item, no meio da carga */
  failOnItem?: string;

  async findItems(): Promise<StoredKnowledgeItem[]> {
    const ids = [...new Set(this.versions.map(({ itemId }) => itemId))].sort();
    return ids
      .map((id) => {
        const versions = this.versions.filter(({ itemId }) => itemId === id).sort((a, b) => b.version - a.version);
        const approved = versions.find(({ status }) => status === 'approved');
        const changedOutsideLoad = versions.some(({ source }) => source !== 'base_json');
        return { id, position: this.positions.get(id)!, latest: versions[0], approved, changedOutsideLoad };
      })
      .sort((a, b) => a.position - b.position);
  }

  async saveVersions(approvedBy: string, decide: (stored: StoredKnowledgeItem[]) => LoadChanges) {
    const { positions, newVersions } = decide(await this.findItems());
    // Só vale no fim: com falha no meio, this.versions fica como estava
    const next = this.versions.map((version) => ({ ...version }));
    for (const { itemId, version, content, replacedVersionId } of newVersions) {
      if (itemId === this.failOnItem) throw new Error('falha no banco');
      const replaced = next.find(({ id }) => id === replacedVersionId);
      if (replaced) replaced.status = 'inactive';
      if (next.some((other) => other.itemId === itemId && other.status === 'approved')) {
        throw new Error('duas versões aprovadas');
      }
      next.push({
        id: randomUUID(),
        itemId,
        version,
        status: 'approved',
        source: 'base_json',
        contentHash: contentHash(content),
        approvedBy,
        approvedAt: new Date(),
        content: structuredClone(content),
      });
    }
    this.versions = next;
    for (const { id, position } of positions) this.positions.set(id, position);
  }
}
