import { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
import { Document } from '@langchain/core/documents';
import type { Embeddings } from '@langchain/core/embeddings';
import type { Audience, KnowledgeItem } from '../domain/types.js';

// Índice vetorial em memória: cada item do base.json vira um Document para a pergunta principal
// e um por variação, todos com o id do item na metadata. A resposta aprovada fica fora do índice:
// nos testes, ela puxava itens de texto parecido (docs/avaliacao/busca-embeddings.md).

export interface ItemMetadata {
  itemId: string;
  topic: string;
  audience: Audience;
  source: 'pergunta' | 'variacao';
}

export function documentsFor(item: KnowledgeItem): Document<ItemMetadata>[] {
  const metadata = (source: ItemMetadata['source']): ItemMetadata => ({
    itemId: item.id,
    topic: item.tema,
    audience: item.publico,
    source,
  });
  return [
    new Document({ pageContent: item.perguntaPrincipal, metadata: metadata('pergunta') }),
    ...item.variacoes.map((variation) => new Document({ pageContent: variation, metadata: metadata('variacao') })),
  ];
}

export interface SearchIndex {
  store: MemoryVectorStore;
  documents: number;
  durationMs: number;
}

/** De onde vêm os vetores dos documentos: devolve um por documento, na mesma ordem */
export type DocumentEmbedder = (documents: Document<ItemMetadata>[], embeddings: Embeddings) => Promise<number[][]>;

/** O modelo gera todos */
export const embedDocuments: DocumentEmbedder = (documents, embeddings) =>
  embeddings.embedDocuments(documents.map(({ pageContent }) => pageContent));

export async function createSearchIndex(
  items: readonly KnowledgeItem[],
  embeddings: Embeddings,
  embedder: DocumentEmbedder = embedDocuments,
): Promise<SearchIndex> {
  const start = performance.now();
  const documents = items.flatMap(documentsFor);
  // O mesmo que o MemoryVectorStore.fromDocuments faz, com os vetores do embedder
  const store = new MemoryVectorStore(embeddings);
  await store.addVectors(await embedder(documents, embeddings), documents);
  return { store, documents: documents.length, durationMs: Math.round(performance.now() - start) };
}
