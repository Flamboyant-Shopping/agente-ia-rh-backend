import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Embeddings locais com o pipeline do Transformers.js substituído por um falso: não baixa nem carrega modelo.
// O teste com o modelo real fica em test/rag (npm run test:rag).

const transformers = vi.hoisted(() => ({ pipeline: vi.fn(), env: { cacheDir: '' } }));
vi.mock('@huggingface/transformers', () => transformers);

const { createEmbeddings } = await import('../src/rag/embeddings.js');
const { TransformersEmbeddings } = await import('../src/rag/transformers-embeddings.js');

const MODEL = 'modelo-de-teste';
const OPTIONS = { pooling: 'mean', normalize: true };

/** O vetor falso é o número que aparece no texto: permite conferir a ordem dos resultados */
const vectorOf = (text: string) => [Number(text.match(/\d+/)?.[0] ?? -1)];
const numberedTexts = (total: number) => Array.from({ length: total }, (_, i) => `texto ${i}`);

const extractor = vi.fn();

beforeEach(() => {
  extractor.mockReset();
  extractor.mockImplementation(async (texts: string[]) => ({ tolist: () => texts.map(vectorOf) }));
  transformers.pipeline.mockReset();
  transformers.pipeline.mockImplementation(async () => extractor);
});

describe('TransformersEmbeddings', () => {
  it('carrega o modelo pedido e extrai com pooling "mean" e normalização', async () => {
    const embeddings = new TransformersEmbeddings(MODEL);
    expect(await embeddings.embedQuery('pergunta 7')).toEqual([7]);
    expect(await embeddings.embedDocuments(['documento 8'])).toEqual([[8]]);
    expect(transformers.pipeline.mock.calls).toEqual([['feature-extraction', MODEL, {}]]);
    expect(extractor.mock.calls).toEqual([
      [['pergunta 7'], OPTIONS],
      [['documento 8'], OPTIONS],
    ]);
  });

  it('troca cada quebra de linha por um espaço, na pergunta e nos documentos', async () => {
    const embeddings = new TransformersEmbeddings(MODEL);
    await embeddings.embedQuery('a\nb\n\nc');
    await embeddings.embedDocuments(['d\ne', 'f\r\ng']);
    expect(extractor.mock.calls.map(([texts]) => texts)).toEqual([['a b  c'], ['d e', 'f\r g']]);
  });

  it('divide os documentos em lotes de 512', async () => {
    await new TransformersEmbeddings(MODEL).embedDocuments(numberedTexts(1025));
    expect(extractor.mock.calls.map(([texts]) => texts.length)).toEqual([512, 512, 1]);
  });

  it('mantém a ordem dos textos mesmo quando o primeiro lote termina por último', async () => {
    const finished: number[] = [];
    extractor.mockImplementation(async (texts: string[]) => {
      if (texts[0] === 'texto 0') await new Promise((done) => setTimeout(done, 20));
      finished.push(texts.length);
      return { tolist: () => texts.map(vectorOf) };
    });
    const vectors = await new TransformersEmbeddings(MODEL).embedDocuments(numberedTexts(513));
    expect(finished).toEqual([1, 512]);
    expect(vectors).toEqual(Array.from({ length: 513 }, (_, i) => [i]));
  });

  it('lista vazia devolve lista vazia, sem carregar o modelo', async () => {
    expect(await new TransformersEmbeddings(MODEL).embedDocuments([])).toEqual([]);
    expect(transformers.pipeline).not.toHaveBeenCalled();
  });

  it('carrega o modelo uma única vez, mesmo com chamadas simultâneas', async () => {
    const embeddings = new TransformersEmbeddings(MODEL);
    await Promise.all([embeddings.embedQuery('1'), embeddings.embedQuery('2'), embeddings.embedDocuments(['3'])]);
    await embeddings.embedQuery('4');
    expect(transformers.pipeline).toHaveBeenCalledTimes(1);
    expect(extractor).toHaveBeenCalledTimes(4);
  });

  it('se o carregamento falhar, as chamadas em espera recebem o erro e a próxima tenta de novo', async () => {
    transformers.pipeline.mockRejectedValueOnce(new Error('sem rede'));
    const embeddings = new TransformersEmbeddings(MODEL);
    const results = await Promise.allSettled([embeddings.embedQuery('1'), embeddings.embedQuery('2')]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(transformers.pipeline).toHaveBeenCalledTimes(1);

    expect(await embeddings.embedQuery('3')).toEqual([3]);
    expect(transformers.pipeline).toHaveBeenCalledTimes(2);
  });
});

describe('createEmbeddings', () => {
  it('mantém os prefixos do e5, o modelo pedido e a pasta .cache', async () => {
    const embeddings = createEmbeddings(MODEL);
    await embeddings.embedQuery('qual o valor?');
    await embeddings.embedDocuments(['o valor é 10']);
    expect(transformers.pipeline.mock.calls).toEqual([['feature-extraction', MODEL, {}]]);
    expect(extractor.mock.calls.map(([texts]) => texts)).toEqual([['query: qual o valor?'], ['passage: o valor é 10']]);
    expect(transformers.env.cacheDir).toBe(resolve(process.cwd(), '.cache'));
  });
});
