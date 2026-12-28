import { Embeddings } from '@langchain/core/embeddings';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import { runCompare, EXIT_DIFFERENT, EXIT_EQUAL, EXIT_INCOMPLETE } from '../src/knowledge/knowledge-compare.js';
import { fileKnowledge } from '../src/knowledge/knowledge-base.js';
import { createStoredEmbedder, EMBEDDING_DIMENSIONS, PROBE_TEXT } from '../src/knowledge/stored-embeddings.js';
import type { SearchQuestion } from '../src/evaluation/search-measure.js';
import { documentsFor, embedDocuments } from '../src/rag/search-index.js';
import { MemoryPublishedKnowledge, publishedItem } from './helpers/memory-published-knowledge.js';

// Vetores no banco (reaproveitar, completar e perceber a troca do modelo) e a comparação com o base.json.
// Os embeddings são falsos: nada é baixado.

const model = vi.hoisted(() => ({ shift: 0, dimensions: 384, failure: undefined as Error | undefined, texts: [] as string[] }));

/** Um vetor por texto, que depende das letras; shift simula outros arquivos do modelo */
class FakeEmbeddings extends Embeddings {
  constructor() {
    super({});
  }

  private vector(text: string): number[] {
    if (model.failure) throw model.failure;
    const vector: number[] = new Array(model.dimensions).fill(model.shift);
    for (const [index, letter] of [...text].entries()) vector[(letter.charCodeAt(0) * 7 + index) % vector.length] += 0.01;
    return vector.map(Math.fround);
  }

  async embedQuery(text: string) {
    return this.vector(text);
  }

  async embedDocuments(texts: string[]) {
    model.texts.push(...texts);
    return texts.map((text) => this.vector(text));
  }
}

vi.mock('../src/rag/embeddings.js', () => ({ createEmbeddings: () => new FakeEmbeddings() }));

const logger = {
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};
const embeddings = new FakeEmbeddings();
const documents = knowledgeItems.flatMap(documentsFor);
let tables: MemoryPublishedKnowledge;

const load = () => createStoredEmbedder(tables, tables.items, logger)(documents, embeddings);
/** Textos gerados na última carga, sem a frase fixa */
const generated = () => model.texts.filter((text) => text !== PROBE_TEXT);

beforeEach(() => {
  Object.assign(model, { shift: 0, dimensions: EMBEDDING_DIMENSIONS, failure: undefined });
  model.texts.length = 0;
  vi.clearAllMocks();
  tables = new MemoryPublishedKnowledge();
});

describe('vetores no banco', () => {
  it('na primeira vez, gera e grava todos; na segunda, só confere a frase fixa', async () => {
    const first = await load();
    expect(first).toEqual(await embedDocuments(documents, embeddings));
    expect(tables.models).toHaveLength(1);
    expect(tables.embeddings).toHaveLength(documents.length);

    model.texts.length = 0;
    expect(await load()).toEqual(first);
    expect(model.texts).toEqual([PROBE_TEXT]);
    expect(tables.embeddings).toHaveLength(documents.length);
  });

  it('versão nova: gera só os vetores dela', async () => {
    await load();
    tables.items[0] = { ...tables.items[0], versionId: 'v2' };
    model.texts.length = 0;
    await load();
    expect(generated()).toEqual(documentsFor(knowledgeItems[0]).map(({ pageContent }) => pageContent));
  });

  it('modelo trocado com o mesmo nome: avisa e gera todos; na volta dos arquivos, reaproveita os antigos', async () => {
    const first = await load();
    model.shift = 0.001;
    model.texts.length = 0;
    const changed = await load();
    expect(changed).not.toEqual(first);
    expect(generated()).toHaveLength(documents.length);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('changed without changing its name'));
    expect(tables.models).toHaveLength(2);

    model.shift = 0;
    model.texts.length = 0;
    expect(await load()).toEqual(first);
    expect(generated()).toEqual([]);
  });

  it('diferença nas últimas casas não é troca de modelo', async () => {
    await load();
    model.shift = 0.00001;
    await load();
    expect(tables.models).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('com falha do banco, o modelo gera todos e nada mais muda', async () => {
    tables.failure = new Error('fora do ar');
    expect(await load()).toEqual(await embedDocuments(documents, embeddings));
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('com falha só ao gravar, usa os que gerou', async () => {
    tables.saveEmbeddings = async () => {
      throw new Error('sem permissão');
    };
    expect(await load()).toHaveLength(documents.length);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('failed to store'));
  });

  it('modelo com outra quantidade de dimensões: usa sem gravar', async () => {
    model.dimensions = 8;
    expect(await load()).toHaveLength(documents.length);
    expect(tables.models).toEqual([]);
  });

  it('falha do modelo é erro, mesmo com todos os vetores no banco: sem ele não há busca', async () => {
    await load();
    model.failure = new Error('sem modelo');
    await expect(load()).rejects.toThrow('sem modelo');
  });
});

describe('comparação com o base.json', () => {
  // 94 perguntas, com textos que a busca conhece
  const questions: SearchQuestion[] = Array.from({ length: 94 }, (_, index) => ({
    id: `T${index}`,
    categoria: 'direta',
    perfilId: 'bruno',
    pergunta: knowledgeItems[index % knowledgeItems.length].perguntaPrincipal,
    esperado: null,
  }));
  let output: string[];
  const compare = (asked = questions) => {
    output = [];
    return runCompare(tables, fileKnowledge, asked, (line) => output.push(line));
  };

  it('com os vetores gravados, tudo igual; sem eles, incompleta, e nada é gravado', async () => {
    expect(await compare()).toBe(EXIT_INCOMPLETE);
    expect(output.at(-1)).toContain('INCOMPLETA');
    expect(tables.models).toEqual([]);

    await load();
    expect(await compare()).toBe(EXIT_EQUAL);
    expect(output.at(-1)).toContain('APROVADA');
    expect(output.join('\n')).toContain('94 iguais');
  });

  it.each<[string, () => void, string]>([
    ['resposta diferente', () => {
      tables.items[2] = publishedItem({ ...knowledgeItems[2], respostaAprovada: 'Outra.' });
    }, 'campo respostaAprovada'],
    ['itens fora de ordem', () => tables.items.reverse(), 'itens ou ordem'],
    ['variações fora de ordem', () => {
      tables.items[2] = publishedItem({ ...knowledgeItems[2], variacoes: [...knowledgeItems[2].variacoes].reverse() });
    }, 'campo variacoes'],
    ['base vazia', () => (tables.items = []), 'nenhum item aprovado'],
  ])('%s: reprova', async (_case, change, message) => {
    await load();
    change();
    expect(await compare()).toBe(EXIT_DIFFERENT);
    expect(output.join('\n')).toContain(message);
  });

  it('vetor com diferença acima do limite: reprova e mostra o documento', async () => {
    await load();
    tables.embeddings[3].vector = tables.embeddings[3].vector.map((value, index) => (index === 5 ? value + 0.0002 : value));
    expect(await compare()).toBe(EXIT_DIFFERENT);
    expect(output.join('\n')).toContain('documento 3: diferença');
  });

  it('vetores de outros arquivos do modelo ou outra quantidade de perguntas: reprova', async () => {
    await load();
    expect(await compare(questions.slice(1))).toBe(EXIT_DIFFERENT);
    model.shift = 0.001;
    expect(await compare()).toBe(EXIT_DIFFERENT);
    expect(output.join('\n')).toContain('outros arquivos do modelo');
  });
});
