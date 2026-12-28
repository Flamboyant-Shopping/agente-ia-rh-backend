import { knowledgeItems, parseKnowledge, topics, type KnowledgeContent } from '../data/loader.js';
import { env } from '../env.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import {
  createRetrieverWithFallback,
  ExcludingRetriever,
  TfidfRetriever,
  type FallbackLogger,
  type Retriever,
} from '../rag/retriever.js';
import type { DocumentEmbedder } from '../rag/search-index.js';
import { buildTopicKeywords, type TopicKeywords } from './topic-keywords.js';
import { versionMark } from './version-content.js';

// Base de conhecimento em uso. Tudo o que depende do conteúdo fica num objeto só, montado por inteiro antes de valer:
// a troca é uma única atribuição, e cada mensagem guarda a base com que começou (pipeline.ts).

/** Último dia (AAAA-MM-DD, em Brasília) em que cada item vale; só os que têm prazo */
export type ValidityById = ReadonlyMap<string, string>;

/**
 * Marca do conteúdo de cada item (versionMark). A memória da conversa guarda a das respostas e só as usa enquanto a marca
 * for a mesma, em qualquer origem da base
 */
export type VersionsById = ReadonlyMap<string, string>;

export interface KnowledgeBase extends KnowledgeContent {
  readonly validUntil: ValidityById;
  readonly versions: VersionsById;
  readonly topicKeywords: TopicKeywords;
  /** Busca desta base: guarda os pesos do TF-IDF e os vetores dos itens dela */
  readonly retriever: Retriever;
}

/** O buscador precisa ter sido criado com os mesmos itens */
export function assembleKnowledgeBase(
  content: KnowledgeContent,
  retriever: Retriever,
  validUntil: ValidityById = new Map(),
): KnowledgeBase {
  return Object.freeze({
    items: content.items,
    topics: content.topics,
    topicKeywords: buildTopicKeywords(content.topics),
    retriever,
    validUntil,
    versions: new Map(content.items.map((item) => [item.id, versionMark(item)])),
  });
}

/** A base sem os itens vencidos no dia. Nada é recalculado; sem nenhum vencido, é a própria base */
export function knowledgeOn(base: KnowledgeBase, day: string): KnowledgeBase {
  const expiredIds = new Set([...base.validUntil].flatMap(([id, lastDay]) => (lastDay < day ? id : [])));
  if (expiredIds.size === 0) return base;
  return Object.freeze({
    ...base,
    items: Object.freeze(base.items.filter(({ id }) => !expiredIds.has(id))),
    versions: new Map([...base.versions].filter(([id]) => !expiredIds.has(id))),
    retriever: new ExcludingRetriever(base.retriever, expiredIds),
  });
}

/** Conteúdo de base.json e topics.json. Com KNOWLEDGE_SOURCE=database, os itens vêm do banco (knowledge-sync.ts) */
export const fileKnowledge: KnowledgeContent = { items: knowledgeItems, topics };

/** Monta a base com a busca de RETRIEVER; no híbrido, sem o modelo de vetores, fica só com a busca por palavras */
export async function buildKnowledgeBase(
  content: KnowledgeContent,
  logger: FallbackLogger,
  retrieverName = env.RETRIEVER,
  embedder?: DocumentEmbedder,
  validUntil?: ValidityById,
): Promise<KnowledgeBase> {
  const retriever = await createRetrieverWithFallback(retrieverName, logger, content.items, embedder);
  return assembleKnowledgeBase(content, retriever, validUntil);
}

/**
 * Base sem nenhum item, para quando não há base confiável (KNOWLEDGE_SOURCE=database, sem banco e sem cópia válida).
 * O que depende da base cai na camada 8; comandos, identificação e atendente não dependem dela. Os temas continuam: com os
 * termos deles, a camada 8 reconhece a dúvida e a camada 4, o dado pessoal
 */
export const unavailableKnowledge = assembleKnowledgeBase({ items: Object.freeze([]), topics }, new TfidfRetriever([]));

// Até o app subir, a base dos arquivos com a busca por palavras, que não carrega modelo
let current = assembleKnowledgeBase(fileKnowledge, new TfidfRetriever(fileKnowledge.items));
let loadedAt = new Date();
/** Instante em que a base em uso deixa de valer sem uma nova confirmação do banco; Infinity: sem limite */
let deadline = Infinity;

/** false quando não há base confiável ou o tempo dela sem confirmação do banco acabou */
export function isKnowledgeAvailable(): boolean {
  return current !== unavailableKnowledge && Date.now() < deadline;
}

/**
 * Base em uso agora, sem os itens vencidos em today: nem o prazo dos itens nem o limite sem o banco dependem da próxima
 * troca. Quem trata uma mensagem ou um pedido chama uma vez, no começo, e usa a mesma até o fim.
 */
export function currentKnowledgeBase(today = dayInSaoPaulo(new Date())): KnowledgeBase {
  return isKnowledgeAvailable() ? knowledgeOn(current, today) : unavailableKnowledge;
}

/** Põe em uso uma base já montada, sem limite de tempo: com a base do banco, o KnowledgeSync o define em seguida */
export function setKnowledgeBase(next: KnowledgeBase) {
  current = next;
  loadedAt = new Date();
  deadline = Infinity;
}

export function setKnowledgeDeadline(next: number) {
  deadline = next;
}

/** Quando a base em uso entrou em uso */
export function knowledgeLoadedAt(): Date {
  return loadedAt;
}

let lastReplacement: Promise<unknown> = Promise.resolve();

/**
 * Troca a base em uso. Confere e monta a nova por inteiro antes; se algo falhar, a atual continua e o erro vai para o log.
 * Trocas pedidas ao mesmo tempo rodam uma de cada vez, na ordem: vale a última. Devolve se a troca foi feita.
 */
export function replaceKnowledgeBase(
  data: { items: unknown; topics: unknown; validUntil?: ValidityById },
  logger: FallbackLogger,
  retrieverName = env.RETRIEVER,
  embedder?: DocumentEmbedder,
): Promise<boolean> {
  const replacement = lastReplacement.then(async () => {
    try {
      const content = parseKnowledge(data.items, data.topics);
      const next = await buildKnowledgeBase(content, logger, retrieverName, embedder, data.validUntil);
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
