import type { Employee, KnowledgeItem } from '../domain/types.js';
import { env } from '../env.js';
import type { KnowledgeBase } from '../knowledge/knowledge-base.js';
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

/** Todos os itens da base liberados para o perfil, ordenados pela busca dela */
export async function searchItems(
  { retriever, items }: KnowledgeBase,
  text: string,
  employee: Employee,
): Promise<RankedItem[]> {
  const results = await retriever.search(text, employee, items.length);
  return results.map(({ score, ...rest }) => ({ ...rest, similarity: score }));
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

/** Vocabulário, IDF e vetores de uma base, calculados uma vez e nunca alterados: base nova tem índice novo */
export class TfidfIndex {
  private readonly totalDocuments: number;
  private readonly documentFrequency = new Map<string, number>();
  private readonly vectorsByItem: ReadonlyMap<string, Vector[]>;

  constructor(items: readonly KnowledgeItem[]) {
    const documents = items.flatMap((item) => phrasesOf(item).map((phrase) => tokenize(phrase)));
    this.totalDocuments = documents.length;
    for (const tokens of documents) {
      for (const token of new Set(tokens)) {
        this.documentFrequency.set(token, (this.documentFrequency.get(token) ?? 0) + 1);
      }
    }
    this.vectorsByItem = new Map(
      items.map((item) => [item.id, phrasesOf(item).map((phrase) => this.vectorize(tokenize(phrase)))]),
    );
  }

  /** Itens (todos desta base) ordenados do mais para o menos parecido com a pergunta */
  rank(question: string, items: readonly KnowledgeItem[]): RankedItem[] {
    const query = this.vectorize(tokenize(question));
    return items
      .map((item) => {
        const vectors = this.vectorsByItem.get(item.id) ?? [];
        const similarity = Math.max(0, ...vectors.map((vector) => cosine(query, vector)));
        return { item, similarity };
      })
      .sort((a, b) => b.similarity - a.similarity);
  }

  /** Pesos em texto, na ordem em que entram nas somas: dois índices com o mesmo texto dão as mesmas notas */
  describeWeights(): string {
    return JSON.stringify({
      totalDocuments: this.totalDocuments,
      documentFrequency: [...this.documentFrequency],
      vectors: [...this.vectorsByItem].map(([id, vectors]) => [id, vectors.map((vector) => [...vector])]),
    });
  }

  // Termo fora do vocabulário recebe o IDF máximo: conta na norma da pergunta e reduz a similaridade
  private idf(token: string): number {
    const df = this.documentFrequency.get(token) ?? 0;
    return Math.log((this.totalDocuments + 1) / (df + 1)) + 1;
  }

  private vectorize(tokens: string[]): Vector {
    const vector: Vector = new Map();
    for (const token of tokens) vector.set(token, (vector.get(token) ?? 0) + 1);
    for (const [token, tf] of vector) vector.set(token, tf * this.idf(token));
    return vector;
  }
}
