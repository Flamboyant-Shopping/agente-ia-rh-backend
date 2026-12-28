import { knowledgeItems } from '../../src/data/loader.js';
import type { PublishedItem, PublishedKnowledgeRepository, StoredEmbedding } from '../../src/database/knowledge.js';
import type { KnowledgeItem } from '../../src/domain/types.js';
import { contentHash, toVersionContent } from '../../src/knowledge/version-content.js';

/** Item como o banco o devolve depois da carga */
export function publishedItem(item: KnowledgeItem, changes: Partial<PublishedItem> = {}): PublishedItem {
  const content = toVersionContent(item);
  return { id: item.id, versionId: `${item.id}-v1`, validUntil: null, contentHash: contentHash(content), content, ...changes };
}

/** Base publicada em memória, com o conteúdo do base.json */
export class MemoryPublishedKnowledge implements PublishedKnowledgeRepository {
  items: PublishedItem[] = knowledgeItems.map((item) => publishedItem(item));
  models: { id: string; name: string; probeText: string; vector: number[] }[] = [];
  embeddings: (StoredEmbedding & { modelId: string })[] = [];
  /** Toda chamada falha com este erro */
  failure?: Error;
  /** Quantas vezes o conteúdo foi lido */
  contentReads = 0;

  private check() {
    if (this.failure) throw this.failure;
  }

  async findPublishedVersions() {
    this.check();
    return this.items.map(({ id, versionId, validUntil }) => ({ id, versionId, validUntil }));
  }

  async findPublishedItems() {
    this.check();
    this.contentReads++;
    return structuredClone(this.items);
  }

  async findEmbeddingModels(name: string, probeText: string) {
    this.check();
    return this.models.filter((model) => model.name === name && model.probeText === probeText).reverse();
  }

  async saveEmbeddingModel(name: string, probeText: string, vector: number[]) {
    this.check();
    const id = `model-${this.models.length + 1}`;
    this.models.push({ id, name, probeText, vector });
    return id;
  }

  async findEmbeddings(modelId: string) {
    this.check();
    return this.embeddings.filter((embedding) => embedding.modelId === modelId);
  }

  async saveEmbeddings(modelId: string, embeddings: StoredEmbedding[]) {
    this.check();
    this.embeddings.push(...embeddings.map((embedding) => ({ ...embedding, modelId })));
  }
}
