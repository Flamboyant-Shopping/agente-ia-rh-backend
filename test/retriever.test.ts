import { Embeddings } from '@langchain/core/embeddings';
import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import type { Employee } from '../src/domain/types.js';
import { EmbeddingsRetriever, TfidfRetriever } from '../src/rag/retriever.js';
import { E5Embeddings } from '../src/rag/embeddings.js';
import { createSearchIndex, documentsFor } from '../src/rag/search-index.js';

// Buscadores sem baixar modelo: o EmbeddingsRetriever roda com embeddings falsos e determinísticos.
// O teste com o modelo real fica em test/rag (npm run test:rag).

/** Vetor de frequência de letras, normalizado: textos com as mesmas palavras ficam próximos */
class EmbeddingsDeLetras extends Embeddings {
  readonly textos: string[] = [];

  constructor() {
    super({});
  }

  private vetor(texto: string): number[] {
    this.textos.push(texto);
    const contagem = new Array(26).fill(0);
    for (const letra of texto.toLowerCase().normalize('NFD')) {
      const indice = letra.charCodeAt(0) - 97;
      if (indice >= 0 && indice < 26) contagem[indice] += 1;
    }
    const norma = Math.hypot(...contagem) || 1;
    return contagem.map((valor) => valor / norma);
  }

  async embedQuery(texto: string) {
    return this.vetor(texto);
  }

  async embedDocuments(textos: string[]) {
    return textos.map((texto) => this.vetor(texto));
  }
}

const perfil = (id: string) => findEmployee(id) as Employee;

describe('índice', () => {
  it('cada item vira um documento para a pergunta e um por variação, sem a resposta aprovada', () => {
    const item = knowledgeItems.find((i) => i.id === 'va-valor')!;
    const documentos = documentsFor(item);
    expect(documentos).toHaveLength(item.variacoes.length + 1);
    expect(documentos.map((d) => d.metadata.source)).toEqual(['pergunta', ...item.variacoes.map(() => 'variacao')]);
    expect(documentos.some((d) => d.pageContent === item.respostaAprovada)).toBe(false);
    for (const documento of documentos) {
      expect(documento.metadata).toMatchObject({ itemId: 'va-valor', topic: item.tema, audience: item.publico });
    }
  });

  it('o formato e5 prefixa perguntas com "query: " e documentos com "passage: "', async () => {
    const base = new EmbeddingsDeLetras();
    const e5 = new E5Embeddings(base);
    await e5.embedQuery('qual o valor?');
    await e5.embedDocuments(['O valor é R$ 1.222,00']);
    expect(base.textos).toEqual(['query: qual o valor?', 'passage: O valor é R$ 1.222,00']);
  });
});

describe('TfidfRetriever', () => {
  it('devolve os itens do perfil com o score do TF-IDF', async () => {
    const resultados = await new TfidfRetriever(knowledgeItems).search('qual o valor do vale?', perfil('bruno'), 3);
    expect(resultados).toHaveLength(3);
    expect(resultados[0].item.id).toBe('va-valor');
    expect(resultados[0].score).toBeCloseTo(1, 5);
  });
});

describe('EmbeddingsRetriever (embeddings falsos)', async () => {
  const embeddings = new EmbeddingsDeLetras();
  const { store, documents: documentos } = await createSearchIndex(knowledgeItems, embeddings);
  const buscador = new EmbeddingsRetriever(store, embeddings, knowledgeItems, { approved: 0.95, generated: 0.89 });

  it('indexa todos os documentos', () => {
    expect(documentos).toBe(knowledgeItems.reduce((total, item) => total + item.variacoes.length + 1, 0));
  });

  it('agrupa por item, com um resultado por item e o melhor score', async () => {
    const resultados = await buscador.search('qual o valor do vale?', perfil('bruno'), 20);
    const ids = resultados.map(({ item }) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const scores = resultados.map(({ score }) => score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    // A pergunta é igual a uma variação de va-valor: cosseno 1
    expect(resultados[0]).toMatchObject({ item: { id: 'va-valor' } });
    expect(resultados[0].score).toBeCloseTo(1, 5);
  });

  it('aplica o filtro de perfil antes da busca', async () => {
    const diego = await buscador.search('qual o valor do vale?', perfil('diego'), 20);
    expect(diego.some(({ item }) => item.id.startsWith('va-'))).toBe(false);
    const planosBruno = (await buscador.search('qual meu plano de saúde?', perfil('bruno'), 20))
      .map(({ item }) => item.id)
      .filter((id) => ['ps-esgo', 'ps-cen1', 'ps-nqc3', 'ps-sem-plano'].includes(id));
    expect(planosBruno).toEqual(['ps-cen1']);
  });

  it('perfil sem itens liberados não busca nada', async () => {
    expect(await buscador.search('qual o valor do vale?', perfil('nao-cadastrado'), 3)).toEqual([]);
  });

  it('respeita o k', async () => {
    expect(await buscador.search('vale', perfil('bruno'), 2)).toHaveLength(2);
  });
});
