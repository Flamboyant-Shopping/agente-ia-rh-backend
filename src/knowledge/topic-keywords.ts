import type { Topic } from '../domain/types.js';
import { normalizeText } from '../pipeline/normalize.js';

/** Termos de cada tema (topics.json), normalizados; tema sem termos cadastrados tem a lista vazia */
export type TopicKeywords = ReadonlyMap<string, readonly string[]>;

export function buildTopicKeywords(topics: readonly Topic[]): TopicKeywords {
  return new Map(topics.map((topic) => [topic.nome, (topic.termos ?? []).map(normalizeText)]));
}
