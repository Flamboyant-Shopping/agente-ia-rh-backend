import { knowledgeItems as allItems } from '../data/loader.js';
import type { KnowledgeItem } from '../domain/types.js';
import { env } from '../env.js';
import type { Thresholds } from '../rag/retriever.js';
import { tokenize } from './normalize.js';

// Busca lexical por TF-IDF com cosseno. Cada frase (pergunta principal e variações) é um documento,
// e a nota do item é a da sua frase mais parecida com a pergunta.
// Em produção, isto seria feito com embeddings semânticos, que entendem sinônimos e paráfrases.

export interface RankedItem {
  item: KnowledgeItem;
  similarity: number;
  /** Decisão do buscador híbrido para a camada 6; sem ela, vale a similaridade contra o limiar */
  approved?: boolean;
  /** Decisão do buscador híbrido para a camada 7; sem ela, vale a similaridade contra o limiar */
  relevant?: boolean;
}

/** O item pode sair como resposta aprovada (camada 6) */
export function passesApproved(result: RankedItem | undefined, thresholds: Thresholds): boolean {
  if (!result) return false;
  return result.approved ?? result.similarity >= thresholds.approved;
}

/** O item é relevante o bastante para a camada 7 (abaixo disso, camada 8 sem chamar o Claude) */
export function passesGenerated(result: RankedItem | undefined, thresholds: Thresholds): boolean {
  if (!result) return false;
  return result.relevant ?? result.similarity >= thresholds.generated;
}

/** Trechos que sempre vão para o Claude (quando relevantes), antes do corte pela margem */
export const MIN_SNIPPETS = 3;

/**
 * Corte dos trechos da camada 7: os 3 primeiros e, depois deles, os que ficam a até MARGEM_TRECHOS do 1º lugar,
 * até MAX_TRECHOS. Substitui o corte fixo nos 3 primeiros, que deixava de fora itens quase empatados.
 */
export function withinMargin(position: number, score: number, topScore: number): boolean {
  if (position < MIN_SNIPPETS) return true;
  // Tolerância para o arredondamento (0,992 - 0,05 = 0,942 precisa entrar)
  return position < env.MAX_TRECHOS && score >= topScore - env.MARGEM_TRECHOS - 1e-9;
}

type Vector = Map<string, number>;

function phrasesOf(item: KnowledgeItem): string[] {
  return [item.perguntaPrincipal, ...item.variacoes];
}

// Vocabulário e IDF calculados uma vez, na carga
const documents = allItems.flatMap((item) => phrasesOf(item).map((phrase) => tokenize(phrase)));
const totalDocuments = documents.length;

const documentFrequency = new Map<string, number>();
for (const tokens of documents) {
  for (const token of new Set(tokens)) {
    documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
}

// Termo fora do vocabulário recebe o IDF máximo: conta na norma da pergunta e reduz a similaridade
function idf(token: string): number {
  const df = documentFrequency.get(token) ?? 0;
  return Math.log((totalDocuments + 1) / (df + 1)) + 1;
}

function vectorize(tokens: string[]): Vector {
  const vector: Vector = new Map();
  for (const token of tokens) vector.set(token, (vector.get(token) ?? 0) + 1);
  for (const [token, tf] of vector) vector.set(token, tf * idf(token));
  return vector;
}

function norm(vector: Vector): number {
  let sum = 0;
  for (const weight of vector.values()) sum += weight * weight;
  return Math.sqrt(sum);
}

function cosine(a: Vector, b: Vector): number {
  const norms = norm(a) * norm(b);
  if (norms === 0) return 0;
  let product = 0;
  for (const [token, weight] of a) product += weight * (b.get(token) ?? 0);
  return product / norms;
}

const vectorsByItem = new Map<string, Vector[]>(
  allItems.map((item) => [item.id, phrasesOf(item).map((phrase) => vectorize(tokenize(phrase)))]),
);

/** Itens ordenados do mais para o menos parecido com a pergunta */
export function rank(question: string, items: KnowledgeItem[]): RankedItem[] {
  const query = vectorize(tokenize(question));
  return items
    .map((item) => {
      const vectors = vectorsByItem.get(item.id) ?? phrasesOf(item).map((f) => vectorize(tokenize(f)));
      const similarity = Math.max(0, ...vectors.map((vector) => cosine(query, vector)));
      return { item, similarity };
    })
    .sort((a, b) => b.similarity - a.similarity);
}
