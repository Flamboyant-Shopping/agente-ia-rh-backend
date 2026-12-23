import type { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
import type { Document } from '@langchain/core/documents';
import type { Embeddings } from '@langchain/core/embeddings';
import { knowledgeItems as allItems } from '../data/loader.js';
import { itemsForEmployee } from '../domain/audience-filter.js';
import type { KnowledgeItem, Employee } from '../domain/types.js';
import { env } from '../env.js';
import { withinMargin, rank } from '../pipeline/search.js';
import { createEmbeddings } from './embeddings.js';
import { createSearchIndex, type ItemMetadata } from './search-index.js';

export type RetrieverName = 'tfidf' | 'embeddings' | 'hibrido';

export interface SearchResult {
  item: KnowledgeItem;
  score: number;
  /** Só no híbrido: o item pode sair como resposta aprovada (camada 6) */
  approved?: boolean;
  /** Só no híbrido: o item vai para o Claude (camada 7) */
  relevant?: boolean;
}

/** Similaridade mínima de cada uso, na escala do próprio buscador */
export interface Thresholds {
  /** Camada 6 devolve a resposta aprovada */
  approved: number;
  /** Camada 7 tenta gerar; abaixo disso, camada 8 */
  generated: number;
}

// A esteira depende só desta interface: os dois buscadores são trocáveis por RETRIEVER
export interface Retriever {
  readonly name: RetrieverName;
  readonly thresholds: Thresholds;
  /** Itens liberados para o perfil, do mais para o menos parecido; o filtro de perfil vem antes da busca */
  search(question: string, employee: Employee, k: number): Promise<SearchResult[]>;
}

/** Busca lexical (TF-IDF com cosseno, ver pipeline/search.ts) */
export class TfidfRetriever implements Retriever {
  readonly name = 'tfidf';

  constructor(
    readonly thresholds: Thresholds = { approved: env.LIMIAR_APROVADA, generated: env.LIMIAR_GERADA },
    private readonly items: KnowledgeItem[] = allItems,
  ) {}

  async search(question: string, employee: Employee, k: number): Promise<SearchResult[]> {
    return rank(question, itemsForEmployee(employee, this.items))
      .slice(0, k)
      .map(({ item, similarity }) => ({ item, score: similarity }));
  }
}

/** Busca semântica por embeddings num MemoryVectorStore do LangChain */
export class EmbeddingsRetriever implements Retriever {
  readonly name = 'embeddings';
  private readonly byId: Map<string, KnowledgeItem>;

  constructor(
    private readonly store: MemoryVectorStore,
    private readonly embeddings: Embeddings,
    readonly thresholds: Thresholds = { approved: env.LIMIAR_APROVADA_EMB, generated: env.LIMIAR_GERADA_EMB },
    private readonly items: KnowledgeItem[] = allItems,
  ) {
    this.byId = new Map(items.map((item) => [item.id, item]));
  }

  async search(question: string, employee: Employee, k: number): Promise<SearchResult[]> {
    // O filtro de perfil roda dentro do store, antes do cálculo de similaridade
    const allowedIds = new Set(itemsForEmployee(employee, this.items).map((item) => item.id));
    if (allowedIds.size === 0) return [];
    const filter = (document: Document) => allowedIds.has((document.metadata as ItemMetadata).itemId);

    const vector = await this.embeddings.embedQuery(question);
    // Cada item tem vários documentos: busca todos os liberados e agrupa pelo melhor de cada item
    const matches = await this.store.similaritySearchVectorWithScore(vector, this.store.memoryVectors.length, filter);

    const bestByItem = new Map<string, number>();
    for (const [document, score] of matches) {
      const { itemId } = document.metadata as ItemMetadata;
      bestByItem.set(itemId, Math.max(score, bestByItem.get(itemId) ?? -Infinity));
    }
    return [...bestByItem]
      .flatMap(([itemId, score]) => {
        const item = this.byId.get(itemId);
        return item ? [{ item, score }] : [];
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}

/** Constante do Reciprocal Rank Fusion: amortece a diferença entre o 1º e os seguintes */
export const RRF_K = 60;
/**
 * Para a camada 6, o 1º do TF-IDF precisa estar entre estes primeiros dos embeddings. Com 3, a avaliação teve
 * 4 respostas prontas com o item errado; com 1 (o mesmo 1º lugar nos dois), a camada 6 fica conservadora.
 */
const EMBEDDINGS_AGREEMENT = 1;

/**
 * TF-IDF + embeddings por Reciprocal Rank Fusion. Cada buscador já aplica o filtro de perfil antes de buscar.
 * - camada 6: só quando o TF-IDF passa do limiar de aprovada e o 1º dele é também o 1º dos embeddings;
 * - camada 7: os 3 primeiros da fusão e os seguintes a até MARGEM_TRECHOS do 1º, até MAX_TRECHOS;
 * - camada 8 sem Claude: só quando os dois ficam abaixo dos próprios limiares de geração.
 * O score é o RRF normalizado: 1 para o 1º lugar nos dois rankings.
 */
export class HybridRetriever implements Retriever {
  readonly name = 'hibrido';

  constructor(
    private readonly tfidf: Retriever,
    private readonly embeddings: Retriever,
    // Os limiares de cada lado continuam valendo nas decisões; estes são só para quem lê o score
    readonly thresholds: Thresholds = { approved: 1, generated: 0 },
  ) {}

  async search(question: string, employee: Employee, k: number): Promise<SearchResult[]> {
    const [lexical, semantic] = await Promise.all([
      this.tfidf.search(question, employee, Number.MAX_SAFE_INTEGER),
      this.embeddings.search(question, employee, Number.MAX_SAFE_INTEGER),
    ]);
    if (lexical.length === 0 && semantic.length === 0) return [];

    const fusion = new Map<string, { item: KnowledgeItem; rrf: number }>();
    for (const ranking of [lexical, semantic]) {
      ranking.forEach(({ item }, position) => {
        const current = fusion.get(item.id) ?? { item, rrf: 0 };
        current.rrf += 1 / (RRF_K + position + 1);
        fusion.set(item.id, current);
      });
    }
    const maxRrf = 2 / (RRF_K + 1);
    const sorted = [...fusion.values()].sort((a, b) => b.rrf - a.rrf);

    const [topLexical] = lexical;
    const agree =
      topLexical !== undefined &&
      topLexical.score >= this.tfidf.thresholds.approved &&
      semantic.slice(0, EMBEDDINGS_AGREEMENT).some(({ item }) => item.id === topLexical.item.id);
    // Com as duas buscas de acordo, o 1º do TF-IDF vai na frente para a camada 6
    if (agree) {
      const index = sorted.findIndex(({ item }) => item.id === topLexical.item.id);
      sorted.unshift(...sorted.splice(index, 1));
    }

    const hasTopic =
      (lexical[0]?.score ?? 0) >= this.tfidf.thresholds.generated ||
      (semantic[0]?.score ?? 0) >= this.embeddings.thresholds.generated;

    // A margem conta a partir do maior score (com a concordância, o 1º da lista pode não ser o maior)
    const topScore = Math.max(...sorted.map(({ rrf }) => rrf)) / maxRrf;
    return sorted.slice(0, k).map(({ item, rrf }, position) => ({
      item,
      score: rrf / maxRrf,
      approved: agree && position === 0,
      relevant: hasTopic && withinMargin(position, rrf / maxRrf, topScore),
    }));
  }
}

export interface RetrieverLogger {
  info(message: string): void;
}

async function createEmbeddingsRetriever(logger: RetrieverLogger): Promise<EmbeddingsRetriever> {
  const embeddings = createEmbeddings();
  const index = await createSearchIndex(allItems, embeddings);
  logger.info(
    `[busca] Índice de embeddings (${env.EMBEDDINGS_MODELO}): ${index.documents} documentos de ${allItems.length} itens em ${index.durationMs} ms`,
  );
  return new EmbeddingsRetriever(index.store, embeddings);
}

/** Cria o buscador configurado em RETRIEVER; com embeddings (ou híbrido), indexa a base e registra o tempo */
export async function createRetriever(
  name: RetrieverName = env.RETRIEVER,
  logger: RetrieverLogger = { info: (message) => console.log(message) },
): Promise<Retriever> {
  if (name === 'tfidf') return new TfidfRetriever();
  const embeddings = await createEmbeddingsRetriever(logger);
  return name === 'embeddings' ? embeddings : new HybridRetriever(new TfidfRetriever(), embeddings);
}

export interface FallbackLogger extends RetrieverLogger {
  error(message: string): void;
}

/** O fetch do Node esconde o motivo (DNS, conexão recusada) em cause */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause === undefined ? String(error) : `${String(error)}; cause: ${String(error.cause)}`;
}

/**
 * Buscador do servidor: no híbrido, se os embeddings não carregarem (sem o modelo em .cache e sem internet, por
 * exemplo), registra o erro e segue só com o TF-IDF até o próximo reinício. RETRIEVER=embeddings continua falhando:
 * quem pediu só embeddings não recebe outra busca. As avaliações usam createRetriever, para nunca medir a busca errada.
 */
export async function createRetrieverWithFallback(name: RetrieverName, logger: FallbackLogger): Promise<Retriever> {
  try {
    return await createRetriever(name, logger);
  } catch (error) {
    if (name !== 'hibrido') throw error;
    logger.error(
      `[search] embeddings model "${env.EMBEDDINGS_MODELO}" could not be loaded: running with keyword search only (tfidf) until restart. ` +
        `Check the model files in .cache and restart the API. Reason: ${describeError(error)}`,
    );
    return new TfidfRetriever();
  }
}
