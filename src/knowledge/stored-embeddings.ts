import type { Document } from '@langchain/core/documents';
import { errorLabel } from '../database/error-label.js';
import type { PublishedKnowledgeRepository, PublishedVersion, StoredEmbedding } from '../database/knowledge.js';
import { env } from '../env.js';
import { embedDocuments, type DocumentEmbedder, type ItemMetadata } from '../rag/search-index.js';
import type { FallbackLogger } from '../rag/retriever.js';

// Vetores da base no banco: a API gera os que faltam, grava e reaproveita na próxima subida.
// O banco só economiza tempo: sem ele, o modelo gera todos, como na base do arquivo.

/** Tamanho das colunas vector(384), o do multilingual-e5-small */
export const EMBEDDING_DIMENSIONS = 384;
/** Maior diferença aceita em cada número do vetor: as últimas casas variam com o lote e o processador */
export const VECTOR_TOLERANCE = 1e-4;
/** Frase fixa que identifica o modelo. Mudar o texto faz todos os vetores serem gerados de novo */
export const PROBE_TEXT = 'Qual é o valor do vale alimentação?';

/** Maior diferença entre dois vetores, número a número */
export function largestDifference(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) return Infinity;
  return a.reduce((largest, value, index) => Math.max(largest, Math.abs(value - b[index])), 0);
}

type Place = Omit<StoredEmbedding, 'vector'>;

/** Versão e posição de cada documento. Os de um item vêm em ordem: a pergunta principal e as variações */
export function placesOf(documents: Document<ItemMetadata>[], versions: readonly PublishedVersion[]): Place[] {
  const versionIds = new Map(versions.map(({ id, versionId }) => [id, versionId]));
  const nextPosition = new Map<string, number>();
  return documents.map(({ metadata: { itemId } }) => {
    const versionId = versionIds.get(itemId);
    if (versionId === undefined) throw new Error(`item ${itemId} has no version in the database`);
    const position = nextPosition.get(itemId) ?? 0;
    nextPosition.set(itemId, position + 1);
    return { versionId, position };
  });
}

export interface StoredVectors {
  /** Ausente quando nenhum modelo gravado gera o mesmo vetor para a frase fixa */
  modelId?: string;
  /** Há vetores deste modelo no banco, mas a frase fixa mudou: os arquivos do modelo foram trocados */
  modelChanged: boolean;
  /** Um por documento; undefined nos que faltam */
  vectors: (number[] | undefined)[];
}

/** Só lê. probe: o vetor que o modelo carregado gera agora para PROBE_TEXT */
export async function readStoredVectors(
  repository: PublishedKnowledgeRepository,
  places: Place[],
  probe: number[],
): Promise<StoredVectors> {
  const models = await repository.findEmbeddingModels(env.EMBEDDINGS_MODELO, PROBE_TEXT);
  // Todos, e não só o último: ao voltar para os arquivos antigos do modelo, os vetores dele servem de novo
  const model = models.find(({ vector }) => largestDifference(vector, probe) <= VECTOR_TOLERANCE);
  if (!model) return { modelChanged: models.length > 0, vectors: places.map(() => undefined) };
  const keyOf = ({ versionId, position }: Place) => `${versionId}:${position}`;
  const stored = new Map((await repository.findEmbeddings(model.id)).map((row) => [keyOf(row), row.vector]));
  return { modelId: model.id, modelChanged: false, vectors: places.map((place) => stored.get(keyOf(place))) };
}

/** Como createStoredEmbedder, mas só lê: os vetores que faltam são gerados e não são gravados. Falha do banco é erro */
export function createReadOnlyEmbedder(
  repository: PublishedKnowledgeRepository,
  versions: readonly PublishedVersion[],
): DocumentEmbedder {
  return async (documents, embeddings) => {
    const [probe] = await embeddings.embedDocuments([PROBE_TEXT]);
    const { vectors } = await readStoredVectors(repository, placesOf(documents, versions), probe);
    const missing = documents.filter((_document, index) => !vectors[index]);
    const created = missing.length > 0 ? await embedDocuments(missing, embeddings) : [];
    let next = 0;
    return vectors.map((vector) => vector ?? created[next++]);
  };
}

/**
 * Vetores do banco para as versões de uma base, com os que faltam gerados e gravados.
 * Falha do banco só vai para o log. Falha do modelo é erro: sem ele, também não há vetor para a pergunta.
 */
export function createStoredEmbedder(
  repository: PublishedKnowledgeRepository,
  versions: readonly PublishedVersion[],
  logger: FallbackLogger,
): DocumentEmbedder {
  return async (documents, embeddings) => {
    const places = placesOf(documents, versions);
    const [probe] = await embeddings.embedDocuments([PROBE_TEXT]);
    if (probe.length !== EMBEDDING_DIMENSIONS) {
      logger.error(
        `[knowledge] the embeddings model has ${probe.length} dimensions and the database stores ${EMBEDDING_DIMENSIONS}: embeddings will not be stored`,
      );
      return embedDocuments(documents, embeddings);
    }

    let stored: StoredVectors;
    try {
      stored = await readStoredVectors(repository, places, probe);
    } catch (error) {
      logger.error(`[knowledge] failed to read the stored embeddings: generating all of them. Reason: ${errorLabel(error)}`);
      return embedDocuments(documents, embeddings);
    }
    if (stored.modelChanged) {
      logger.error(
        `[knowledge] embeddings model "${env.EMBEDDINGS_MODELO}" changed without changing its name: the stored embeddings no longer match. ` +
          'Generating all of them again. Check the model files and run the search evaluation',
      );
    }

    const missing = documents.flatMap((document, index) => (stored.vectors[index] ? [] : [{ document, index }]));
    const vectors = [...stored.vectors];
    if (missing.length > 0) {
      const created = await embedDocuments(
        missing.map(({ document }) => document),
        embeddings,
      );
      missing.forEach(({ index }, i) => (vectors[index] = created[i]));
      try {
        const modelId = stored.modelId ?? (await repository.saveEmbeddingModel(env.EMBEDDINGS_MODELO, PROBE_TEXT, probe));
        await repository.saveEmbeddings(
          modelId,
          missing.map(({ index }, i) => ({ ...places[index], vector: created[i] })),
        );
      } catch (error) {
        logger.error(
          `[knowledge] failed to store the new embeddings: they are in use and will be generated again on the next load. Reason: ${errorLabel(error)}`,
        );
      }
    }
    logger.info(`[knowledge] embeddings: ${documents.length - missing.length} reused, ${missing.length} generated`);
    return vectors as number[][];
  };
}
