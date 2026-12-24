import { knowledgeItems, parseKnowledge, topics, type KnowledgeContent } from '../data/loader.js';
import { env } from '../env.js';
import { createRetrieverWithFallback, TfidfRetriever, type FallbackLogger, type Retriever } from '../rag/retriever.js';
import { buildTopicKeywords, type TopicKeywords } from './topic-keywords.js';

// Base de conhecimento em uso. Tudo o que depende do conteúdo fica num objeto só, montado por inteiro antes de valer:
// a troca é uma única atribuição, e cada mensagem guarda a base com que começou (pipeline.ts).

export interface KnowledgeBase extends KnowledgeContent {
  readonly topicKeywords: TopicKeywords;
  /** Busca desta base: guarda os pesos do TF-IDF e os vetores dos itens dela */
  readonly retriever: Retriever;
}

/** O buscador precisa ter sido criado com os mesmos itens */
export function assembleKnowledgeBase(content: KnowledgeContent, retriever: Retriever): KnowledgeBase {
  return Object.freeze({
    items: content.items,
    topics: content.topics,
    topicKeywords: buildTopicKeywords(content.topics),
    retriever,
  });
}

/** Conteúdo de base.json e topics.json, a única fonte das respostas */
export const fileKnowledge: KnowledgeContent = { items: knowledgeItems, topics };

/** Monta a base com a busca de RETRIEVER; no híbrido, sem o modelo de vetores, fica só com a busca por palavras */
export async function buildKnowledgeBase(
  content: KnowledgeContent,
  logger: FallbackLogger,
  retrieverName = env.RETRIEVER,
): Promise<KnowledgeBase> {
  return assembleKnowledgeBase(content, await createRetrieverWithFallback(retrieverName, logger, content.items));
}

// Até o app subir, a base dos arquivos com a busca por palavras, que não carrega modelo
let current = assembleKnowledgeBase(fileKnowledge, new TfidfRetriever(fileKnowledge.items));

/** Base em uso agora. Quem trata uma mensagem ou um pedido chama uma vez, no começo, e usa a mesma até o fim */
export function currentKnowledgeBase(): KnowledgeBase {
  return current;
}

/** Põe em uso uma base já montada */
export function setKnowledgeBase(next: KnowledgeBase) {
  current = next;
}

let lastReplacement: Promise<unknown> = Promise.resolve();

/**
 * Troca a base em uso. Confere e monta a nova por inteiro antes; se algo falhar, a atual continua e o erro vai para o log.
 * Trocas pedidas ao mesmo tempo rodam uma de cada vez, na ordem: vale a última. Devolve se a troca foi feita.
 * Ainda sem rota nem comando.
 */
export function replaceKnowledgeBase(
  data: { items: unknown; topics: unknown },
  logger: FallbackLogger,
  retrieverName = env.RETRIEVER,
): Promise<boolean> {
  const replacement = lastReplacement.then(async () => {
    try {
      const next = await buildKnowledgeBase(parseKnowledge(data.items, data.topics), logger, retrieverName);
      setKnowledgeBase(next);
      logger.info(`[knowledge] knowledge base replaced: ${next.items.length} items, search ${next.retriever.name}`);
      return true;
    } catch (error) {
      logger.error(`[knowledge] new knowledge base rejected, the current one stays in use. Reason: ${String(error)}`);
      return false;
    }
  });
  lastReplacement = replacement;
  return replacement;
}
