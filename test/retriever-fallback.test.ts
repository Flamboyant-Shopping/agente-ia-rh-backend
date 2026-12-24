import { Embeddings } from '@langchain/core/embeddings';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import type { Employee } from '../src/domain/types.js';
import { createRetriever, createRetrieverWithFallback, TfidfRetriever } from '../src/rag/retriever.js';

// Queda do híbrido para o TF-IDF quando o modelo não carrega. Os embeddings são falsos: nada é baixado.

const model = vi.hoisted(() => ({ failure: undefined as Error | undefined }));

vi.mock('../src/rag/embeddings.js', () => ({ createEmbeddings: () => new FakeEmbeddings() }));

class FakeEmbeddings extends Embeddings {
  constructor() {
    super({});
  }

  async embedQuery() {
    if (model.failure) throw model.failure;
    return [1, 0];
  }

  async embedDocuments(texts: string[]) {
    if (model.failure) throw model.failure;
    return texts.map(() => [1, 0]);
  }
}

const logger = {
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};

beforeEach(() => {
  model.failure = undefined;
  logger.info.mockClear();
  logger.error.mockClear();
});

describe('buscador do servidor', () => {
  it('com o modelo disponível, o híbrido continua híbrido e não registra erro', async () => {
    const retriever = await createRetrieverWithFallback('hibrido', logger, knowledgeItems);
    expect(retriever.name).toBe('hibrido');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('sem o modelo, o híbrido vira a busca por palavras e registra um erro com o modelo e o motivo', async () => {
    model.failure = new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') });
    const retriever = await createRetrieverWithFallback('hibrido', logger, knowledgeItems);

    expect(retriever.name).toBe('tfidf');
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [message] = logger.error.mock.calls[0];
    expect(message).toContain('multilingual-e5-small');
    expect(message).toContain('keyword search only');
    expect(message).toContain('fetch failed');
    expect(message).toContain('getaddrinfo ENOTFOUND');

    const bruno = findEmployee('bruno') as Employee;
    const question = 'qual o valor do vale?';
    const keywordOnly = new TfidfRetriever(knowledgeItems);
    expect(await retriever.search(question, bruno, 5)).toEqual(await keywordOnly.search(question, bruno, 5));
  });

  it('com RETRIEVER=embeddings, a falha do modelo continua impedindo a subida', async () => {
    model.failure = new Error('sem modelo');
    await expect(createRetrieverWithFallback('embeddings', logger, knowledgeItems)).rejects.toThrow('sem modelo');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('createRetriever, usado nas avaliações, não troca de busca: a falha aparece', async () => {
    model.failure = new Error('sem modelo');
    await expect(createRetriever('hibrido', logger, knowledgeItems)).rejects.toThrow('sem modelo');
  });
});
