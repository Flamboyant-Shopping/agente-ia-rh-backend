import type { KnowledgeRepository, StoredKnowledgeItem } from '../database/knowledge.js';
import type { KnowledgeItem } from '../domain/types.js';
import { compareContent, contentHash, toVersionContent } from './version-content.js';

// Conferência do banco com o base.json, campo a campo. Só lê.

/** Uma linha por diferença; lista vazia quando o banco tem o mesmo conteúdo do arquivo */
export function findDifferences(items: readonly KnowledgeItem[], stored: StoredKnowledgeItem[]): string[] {
  const storedById = new Map(stored.map((item) => [item.id, item]));
  const idsInFile = new Set(items.map(({ id }) => id));
  const inFile = items.flatMap((item) => {
    const found = storedById.get(item.id);
    if (!found) return [`${item.id}: não está no banco`];
    const { approved } = found;
    if (!approved) return [`${item.id}: está no banco sem versão aprovada`];
    const differences = compareContent(toVersionContent(item), approved.content).map(
      ({ field, inFile: fileValue, inDatabase }) =>
        `${item.id}, campo ${field}: base.json ${JSON.stringify(fileValue)} | banco ${JSON.stringify(inDatabase)}`,
    );
    // Com o hash errado, a API recusa a base inteira
    if (contentHash(approved.content) !== approved.contentHash) {
      differences.push(`${item.id}: o hash gravado não corresponde ao conteúdo da versão ${approved.version}`);
    }
    return differences;
  });
  const onlyInDatabase = stored
    .filter(({ id, approved }) => approved && !idsInFile.has(id))
    .map(({ id }) => `${id}: está aprovado no banco e não está no base.json`);
  return [...inFile, ...onlyInDatabase, ...findOrderDifference(items, stored)];
}

/** Só entre os itens que estão nos dois lados: a falta de um deles já foi apontada */
function findOrderDifference(items: readonly KnowledgeItem[], stored: StoredKnowledgeItem[]): string[] {
  const idsInDatabase = new Set(stored.map(({ id }) => id));
  const fileOrder = items.map(({ id }) => id).filter((id) => idsInDatabase.has(id));
  const idsInBoth = new Set(fileOrder);
  const databaseOrder = stored.map(({ id }) => id).filter((id) => idsInBoth.has(id));
  const position = fileOrder.findIndex((id, index) => id !== databaseOrder[index]);
  if (position === -1) return [];
  return [`ordem dos itens: a partir da posição ${position}, base.json ${fileOrder[position]} | banco ${databaseOrder[position]}`];
}

/** Devolve o código de saída: 1 se houver diferença */
export async function runCheck(
  repository: KnowledgeRepository,
  items: readonly KnowledgeItem[],
  print: (line: string) => void,
): Promise<number> {
  const stored = await repository.findItems();
  const differences = findDifferences(items, stored);
  const approvedCount = stored.filter(({ approved }) => approved).length;
  print(`Itens no base.json: ${items.length}. Aprovados no banco: ${approvedCount}.`);
  for (const difference of differences) print(`- ${difference}`);
  print(
    differences.length === 0
      ? 'Conferência aprovada: o banco tem o mesmo conteúdo do base.json, campo a campo.'
      : `Conferência REPROVADA: ${differences.length} diferença(s).`,
  );
  return differences.length === 0 ? 0 : 1;
}
