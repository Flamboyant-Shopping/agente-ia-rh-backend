import { resolve } from 'node:path';
import { env as transformers } from '@huggingface/transformers';
import { Embeddings } from '@langchain/core/embeddings';
import { env } from '../env.js';
import { TransformersEmbeddings } from './transformers-embeddings.js';

// Embeddings locais (Transformers.js). O modelo é baixado na primeira execução e fica em .cache/.
transformers.cacheDir = resolve(process.cwd(), '.cache');

/**
 * Formato da família e5: perguntas com "query: " e documentos com "passage: ".
 * Sem os prefixos, a similaridade cai e a ordem dos resultados piora.
 */
export class E5Embeddings extends Embeddings {
  constructor(private readonly base: Embeddings) {
    super({});
  }

  embedQuery(text: string): Promise<number[]> {
    return this.base.embedQuery(`query: ${text}`);
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.base.embedDocuments(texts.map((text) => `passage: ${text}`));
  }
}

export function createEmbeddings(model = env.EMBEDDINGS_MODELO): Embeddings {
  // O TransformersEmbeddings usa pooling "mean" com vetores normalizados, como o e5 pede
  return new E5Embeddings(new TransformersEmbeddings(model));
}
