import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems, topics } from '../src/data/loader.js';
import { createSearchMeasurer, usesSearch, type SearchQuestion } from '../src/evaluation/search-measure.js';
import {
  compareWithReference,
  toOutcome,
  type SearchOutcome,
  type SearchReference,
} from '../src/evaluation/search-reference.js';
import { buildTopicKeywords } from '../src/knowledge/topic-keywords.js';
import * as conversation from '../src/pipeline/conversation.js';
import { normalizeText } from '../src/pipeline/normalize.js';
import * as search from '../src/pipeline/search.js';
import { TfidfRetriever } from '../src/rag/retriever.js';

// Medição e comparação com a referência da busca, sem o modelo de embeddings. A conferência de verdade é do avaliar:busca

describe('comparação com a referência', () => {
  const outcome: SearchOutcome = { first: 'va-valor', score: 0.8, decision: 'approved', usedPrevious: false };
  const referenceWith = (change: Partial<SearchOutcome> = {}, name: 'hibrido' | 'tfidf' | 'embeddings' = 'hibrido') => {
    const reference: SearchReference = {
      embeddingsModel: 'modelo',
      questions: { P01: { hibrido: outcome, tfidf: outcome, embeddings: outcome } },
    };
    reference.questions.P01[name] = { ...outcome, ...change };
    return reference;
  };

  it('resultado igual não tem diferença', () => {
    expect(compareWithReference(referenceWith(), referenceWith())).toEqual([]);
  });

  it.each<Partial<SearchOutcome>>([
    { first: 'va-operadora' },
    { first: null },
    { score: 0.801 },
    { score: Number.NaN },
    { decision: 'generated' },
    { usedPrevious: true },
  ])('qualquer mudança aparece, em qualquer modo: %o', (change) => {
    for (const name of ['hibrido', 'tfidf', 'embeddings'] as const) {
      const differences = compareWithReference(referenceWith(), referenceWith(change, name));
      expect(differences).toHaveLength(1);
      expect(differences[0]).toContain(`P01 (${name})`);
    }
  });

  it('só os vetores do modelo aceitam uma variação nas últimas casas', () => {
    const change = { score: 0.80001 };
    expect(compareWithReference(referenceWith(), referenceWith(change, 'embeddings'))).toEqual([]);
    expect(compareWithReference(referenceWith(), referenceWith(change, 'tfidf'))).toHaveLength(1);
    expect(compareWithReference(referenceWith(), referenceWith(change, 'hibrido'))).toHaveLength(1);
  });

  it('pergunta a mais, pergunta a menos e outro modelo também reprovam', () => {
    const empty: SearchReference = { embeddingsModel: 'modelo', questions: {} };
    expect(compareWithReference(empty, referenceWith())).toHaveLength(3);
    expect(compareWithReference(referenceWith(), empty)).toHaveLength(3);
    expect(compareWithReference(referenceWith(), { ...referenceWith(), embeddingsModel: 'outro' })).toHaveLength(1);
  });
});

describe('medição de uma pergunta', () => {
  const { measure } = createSearchMeasurer({ ...search, ...conversation, findEmployee, normalizeText }, buildTopicKeywords(topics));
  const retriever = new TfidfRetriever(knowledgeItems, { approved: 0.55, generated: 0.25 });
  const outcomeOf = async (pergunta: string, anterior?: string) =>
    toOutcome(await measure(retriever, { id: 'T1', categoria: 'teste', perfilId: 'bruno', pergunta, anterior, esperado: null }));

  it('registra o 1º lugar, a decisão e o uso da pergunta anterior', async () => {
    expect(await outcomeOf('qual o valor do vale?')).toMatchObject({
      first: 'va-valor',
      decision: 'approved',
      usedPrevious: false,
    });
    expect(await outcomeOf('como falei, nesse caso?', 'qual o valor do vale?')).toMatchObject({
      first: 'va-valor',
      decision: 'generated',
      usedPrevious: true,
    });
    expect(await outcomeOf('como funciona a PLR?')).toMatchObject({ decision: 'uncertain', usedPrevious: false });
  });

  it('94 perguntas do conjunto passam pela busca', () => {
    const file = new URL('./evaluation/perguntas.json', import.meta.url);
    const questions = JSON.parse(readFileSync(file, 'utf8')) as SearchQuestion[];
    expect(questions.filter(usesSearch)).toHaveLength(94);
  });
});
