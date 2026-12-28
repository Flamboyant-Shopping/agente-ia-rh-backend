import type { PublishedKnowledgeRepository } from '../database/knowledge.js';
import { findEmployee, parseKnowledge, type KnowledgeContent } from '../data/loader.js';
import type { KnowledgeItem } from '../domain/types.js';
import { env } from '../env.js';
import { createSearchMeasurer, type SearchQuestion } from '../evaluation/search-measure.js';
import { compareWithReference, RETRIEVER_NAMES, toOutcome, type SearchReference } from '../evaluation/search-reference.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import * as conversation from '../pipeline/conversation.js';
import { normalizeText } from '../pipeline/normalize.js';
import * as search from '../pipeline/search.js';
import { createRetriever, HybridRetriever, TfidfRetriever, type Retriever, type RetrieverName } from '../rag/retriever.js';
import { documentsFor, embedDocuments, type DocumentEmbedder } from '../rag/search-index.js';
import { activeOn, toKnowledgeData } from './published-knowledge.js';
import {
  largestDifference,
  placesOf,
  PROBE_TEXT,
  readStoredVectors,
  VECTOR_TOLERANCE,
  type StoredVectors,
} from './stored-embeddings.js';
import { buildTopicKeywords } from './topic-keywords.js';
import { canonicalJson, compareContent, toVersionContent } from './version-content.js';

// Compara a base que a API montaria com o banco e a que ela monta com o base.json: conteúdo, documentos, pesos, vetores e
// resultado das perguntas da avaliação. Só lê: um vetor que falta no banco não é gravado.

/** Perguntas da avaliação que passam pela busca */
export const EXPECTED_QUESTIONS = 94;

export const EXIT_EQUAL = 0;
export const EXIT_DIFFERENT = 1;
/** O que existe é igual, mas faltam vetores no banco: nada foi provado sobre eles */
export const EXIT_INCOMPLETE = 2;

function compareItems(inFile: readonly KnowledgeItem[], inDatabase: readonly KnowledgeItem[]): string[] {
  const fileOrder = inFile.map(({ id }) => id).join(', ');
  const databaseOrder = inDatabase.map(({ id }) => id).join(', ');
  // Fora de ordem, a comparação um a um não diria mais nada
  if (fileOrder !== databaseOrder) return [`itens ou ordem: base.json [${fileOrder}] | banco [${databaseOrder}]`];
  return inFile.flatMap((item, index) =>
    compareContent(toVersionContent(item), toVersionContent(inDatabase[index])).map(({ field }) => `${item.id}: campo ${field}`),
  );
}

function compareDocuments(inFile: readonly KnowledgeItem[], inDatabase: readonly KnowledgeItem[]) {
  const describe = (items: readonly KnowledgeItem[]) =>
    items.flatMap(documentsFor).map(({ pageContent, metadata }) => canonicalJson({ pageContent, metadata }));
  const [fileDocuments, databaseDocuments] = [describe(inFile), describe(inDatabase)];
  const differences =
    fileDocuments.length === databaseDocuments.length
      ? fileDocuments.flatMap((document, index) => (document === databaseDocuments[index] ? [] : [`documento ${index}`]))
      : [`quantidade de documentos: ${fileDocuments.length} no base.json, ${databaseDocuments.length} no banco`];
  return { total: fileDocuments.length, differences };
}

async function createRetrievers(
  items: readonly KnowledgeItem[],
  embedder: DocumentEmbedder,
): Promise<Record<RetrieverName, Retriever>> {
  const tfidf = new TfidfRetriever(items);
  const embeddings = await createRetriever('embeddings', { info: () => {} }, items, embedder);
  return { tfidf, embeddings, hibrido: new HybridRetriever(tfidf, embeddings) };
}

/** Resultado de cada pergunta nos três modos, e os 3 primeiros itens de cada um */
async function measureQuestions(
  retrievers: Record<RetrieverName, Retriever>,
  questions: SearchQuestion[],
  { topics }: KnowledgeContent,
) {
  const { measure } = createSearchMeasurer(
    { ...search, ...conversation, findEmployee, normalizeText },
    buildTopicKeywords(topics),
  );
  const outcomes: SearchReference = { embeddingsModel: env.EMBEDDINGS_MODELO, questions: {} };
  const topItems = new Map<string, string>();
  for (const question of questions) {
    for (const name of RETRIEVER_NAMES) {
      const measured = await measure(retrievers[name], question);
      (outcomes.questions[question.id] ??= {})[name] = toOutcome(measured);
      topItems.set(`${question.id} (${name})`, measured.top.map(({ item }) => item.id).join(', '));
    }
  }
  return { outcomes, topItems };
}

/** Devolve o código de saída */
export async function runCompare(
  repository: PublishedKnowledgeRepository,
  file: KnowledgeContent,
  questions: SearchQuestion[],
  print: (line: string) => void,
): Promise<number> {
  let failures = 0;
  const report = (label: string, equal: string, differences: string[]) => {
    print(differences.length === 0 ? `${label}: ${equal}` : `${label}: ${differences.length} DIFERENÇA(S)`);
    for (const difference of differences) print(`- ${difference}`);
    failures += differences.length;
  };

  const published = activeOn(await repository.findPublishedItems(), dayInSaoPaulo(new Date()));
  if (published.length === 0) {
    print('Comparação REPROVADA: o banco não tem nenhum item aprovado e no prazo.');
    return EXIT_DIFFERENT;
  }
  const data = toKnowledgeData(published);
  const database = parseKnowledge(data.items, data.topics);

  report('Itens', `${file.items.length} iguais, na mesma ordem`, compareItems(file.items, database.items));
  const documents = compareDocuments(file.items, database.items);
  report('Documentos da busca', `${documents.total} iguais, na mesma ordem`, documents.differences);
  const weightsOf = ({ items }: KnowledgeContent) => new search.TfidfIndex(items).describeWeights();
  report('Pesos da busca por palavras', 'iguais', weightsOf(file) === weightsOf(database) ? [] : ['os pesos são diferentes']);
  if (failures > 0) {
    print('Comparação REPROVADA. Os vetores e as perguntas não foram comparados: dependem do que está acima.');
    return EXIT_DIFFERENT;
  }

  const captured: { fileVectors: number[][]; stored?: StoredVectors } = { fileVectors: [] };
  const fileRetrievers = await createRetrievers(file.items, async (fileDocuments, embeddings) => {
    captured.fileVectors = await embedDocuments(fileDocuments, embeddings);
    return captured.fileVectors;
  });
  const databaseRetrievers = await createRetrievers(database.items, async (databaseDocuments, embeddings) => {
    const [probe] = await embeddings.embedDocuments([PROBE_TEXT]);
    const stored = await readStoredVectors(repository, placesOf(databaseDocuments, published), probe);
    captured.stored = stored;
    return stored.vectors.map((vector, index) => vector ?? captured.fileVectors[index]);
  });

  const storedVectors = captured.stored?.vectors ?? [];
  const missing = storedVectors.filter((vector) => !vector).length;
  let largest = 0;
  const vectorDifferences = storedVectors.flatMap((vector, index) => {
    if (!vector) return [];
    const difference = largestDifference(vector, captured.fileVectors[index]);
    largest = Math.max(largest, difference);
    return difference <= VECTOR_TOLERANCE ? [] : [`documento ${index}: diferença de ${difference}`];
  });
  report(
    'Vetores',
    `${storedVectors.length - missing} comparados, maior diferença ${largest.toExponential(1)} (limite ${VECTOR_TOLERANCE})`,
    vectorDifferences,
  );
  if (captured.stored?.modelChanged) {
    report('Modelo dos vetores', '', ['os vetores do banco são de outros arquivos do modelo, com o mesmo nome']);
  }

  const inFile = await measureQuestions(fileRetrievers, questions, file);
  const inDatabase = await measureQuestions(databaseRetrievers, questions, database);
  const questionDifferences = compareWithReference(inFile.outcomes, inDatabase.outcomes);
  for (const [question, items] of inFile.topItems) {
    const databaseItems = inDatabase.topItems.get(question);
    if (items !== databaseItems) questionDifferences.push(`${question}: 3 primeiros eram ${items}; agora são ${databaseItems}`);
  }
  if (questions.length !== EXPECTED_QUESTIONS) {
    questionDifferences.push(`foram lidas ${questions.length} perguntas, e não ${EXPECTED_QUESTIONS}`);
  }
  report('Perguntas ("era": base.json; "agora": banco)', `${questions.length} iguais, nos três modos`, questionDifferences);

  if (failures > 0) {
    print('Comparação REPROVADA.');
    return EXIT_DIFFERENT;
  }
  if (missing > 0) {
    print(
      `Comparação INCOMPLETA: tudo o que existe é igual, mas faltam ${missing} vetores no banco. ` +
        'A API grava os que faltam ao subir com KNOWLEDGE_SOURCE=database: suba e repita.',
    );
    return EXIT_INCOMPLETE;
  }
  print('Comparação APROVADA: a base do banco é igual à do base.json.');
  return EXIT_EQUAL;
}
