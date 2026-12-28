import { KnowledgeFormatError, type PublishedItem, type PublishedVersion } from '../database/knowledge.js';
import { fileKnowledge, type ValidityById } from './knowledge-base.js';
import { contentHash, toItemData } from './version-content.js';

// Da base publicada no banco (ou na cópia dela) para o formato que a troca da base recebe.

/** Só os que estão no prazo. day: AAAA-MM-DD em Brasília; o último dia ainda vale */
export function activeOn<T extends PublishedVersion>(versions: readonly T[], day: string): T[] {
  return versions.filter(({ validUntil }) => validUntil === null || validUntil >= day);
}

/** Muda quando um item entra, sai, troca de versão ou troca de lugar */
export function fingerprintOf(versions: readonly PublishedVersion[]): string {
  return versions.map(({ id, versionId }) => `${id}:${versionId}`).join('|');
}

/**
 * Itens no formato do base.json, com os temas do topics.json e o prazo de cada item. Ainda por conferir: quem confere é
 * o parseKnowledge
 */
export function toKnowledgeData(items: readonly PublishedItem[]): {
  items: unknown[];
  topics: unknown;
  validUntil: ValidityById;
} {
  return {
    validUntil: new Map(items.flatMap(({ id, validUntil }) => (validUntil === null ? [] : [[id, validUntil] as const]))),
    items: items.map(({ id, contentHash: expectedHash, content }) => {
      if (contentHash(content) !== expectedHash) {
        throw new KnowledgeFormatError(`O hash gravado não corresponde ao conteúdo do item ${id}.`);
      }
      return toItemData(id, content);
    }),
    topics: fileKnowledge.topics,
  };
}
