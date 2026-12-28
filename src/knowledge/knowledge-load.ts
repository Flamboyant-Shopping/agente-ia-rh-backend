import type { ItemPosition, KnowledgeRepository, NewVersion, StoredKnowledgeItem } from '../database/knowledge.js';
import type { KnowledgeItem } from '../domain/types.js';
import { compareContent, toVersionContent } from './version-content.js';

// Carga do base.json para o banco. Só pelo comando knowledge:load, nunca na subida da API. Os itens chegam já validados
// (parseKnowledge). Serve para um banco vazio e para itens nunca alterados por fora dela: os outros mudam só por rascunho e
// aprovação (knowledge-versions.ts).

/** Quem aprova na carga: não é uma pessoa. A aprovação de verdade, do RH, virá em outra versão */
export const LOAD_APPROVER = 'carga inicial do base.json';

export type ItemPlan =
  | { action: 'create'; id: string; newVersion: NewVersion }
  | { action: 'update'; id: string; newVersion: NewVersion; fields: string[] }
  | { action: 'unchanged'; id: string }
  /** Não é sobrescrito: alguém precisa decidir qual texto vale */
  | { action: 'conflict'; id: string; reason: string }
  /** Aprovado no banco e fora do arquivo: só gera aviso */
  | { action: 'missing'; id: string };

function planItem(item: KnowledgeItem, stored: StoredKnowledgeItem | undefined): ItemPlan {
  const { id } = item;
  const content = toVersionContent(item);
  if (!stored) return { action: 'create', id, newVersion: { itemId: id, version: 1, content } };

  const { approved, latest } = stored;
  // Inativado por fora da carga: gravar o arquivo traria o item de volta
  if (!approved || !latest) return { action: 'conflict', id, reason: 'está no banco sem nenhuma versão aprovada' };
  const fields = compareContent(content, approved.content).map(({ field }) => field);
  if (fields.length === 0) return { action: 'unchanged', id };
  // O histórico inteiro conta, inclusive rascunho: o banco é a fonte oficial, e o item passa a mudar só pela aprovação
  if (stored.changedOutsideLoad) {
    const reason = `já foi alterado no banco por fora da carga e é diferente do arquivo em: ${fields.join(', ')}`;
    return { action: 'conflict', id, reason };
  }
  const newVersion = { itemId: id, version: latest.version + 1, content, replacedVersionId: approved.id };
  return { action: 'update', id, newVersion, fields };
}

/** O que a carga faria com cada item do arquivo e com os que só estão no banco */
export function planLoad(items: readonly KnowledgeItem[], stored: StoredKnowledgeItem[]): ItemPlan[] {
  const storedById = new Map(stored.map((item) => [item.id, item]));
  const idsInFile = new Set(items.map(({ id }) => id));
  return [
    ...items.map((item) => planItem(item, storedById.get(item.id))),
    ...stored
      .filter(({ id, approved }) => approved && !idsInFile.has(id))
      .map(({ id }): ItemPlan => ({ action: 'missing', id })),
  ];
}

/**
 * Itens novos ou fora de lugar. A ordem é a do arquivo; os que só estão no banco vão para o fim, na ordem em que estavam.
 * Se algum item já foi alterado por fora da carga, a ordem do banco fica, e os novos entram no fim.
 */
export function planPositions(items: readonly KnowledgeItem[], stored: StoredKnowledgeItem[]): ItemPosition[] {
  const idsInFile = new Set(items.map(({ id }) => id));
  const currentPosition = new Map(stored.map(({ id, position }) => [id, position]));
  if (stored.some(({ changedOutsideLoad }) => changedOutsideLoad)) {
    const next = Math.max(...currentPosition.values()) + 1;
    return items.filter(({ id }) => !currentPosition.has(id)).map(({ id }, index) => ({ id, position: next + index }));
  }
  return [...items, ...stored.filter(({ id }) => !idsInFile.has(id))]
    .map(({ id }, position) => ({ id, position }))
    .filter(({ id, position }) => currentPosition.get(id) !== position);
}

function describePlan(plan: ItemPlan): string | undefined {
  switch (plan.action) {
    case 'create':
      return `- ${plan.id}: item novo, versão 1`;
    case 'update':
      return `- ${plan.id}: versão ${plan.newVersion.version}, no lugar da aprovada. Mudou: ${plan.fields.join(', ')}`;
    case 'conflict':
      return `- ${plan.id}: CONFLITO, não será sobrescrito: ${plan.reason}`;
    case 'missing':
      return `- ${plan.id}: AVISO, está aprovado no banco e saiu do base.json. Nada muda nele`;
    case 'unchanged':
      return undefined;
  }
}

/**
 * Compara o arquivo com o banco e, só com write, grava. Os conflitos ficam de fora, e os outros itens são gravados.
 * Devolve o código de saída: 1 se houver conflito.
 */
export async function runLoad(
  repository: KnowledgeRepository,
  items: readonly KnowledgeItem[],
  write: boolean,
  print: (line: string) => void,
): Promise<number> {
  let plan: ItemPlan[] = [];
  let positions: ItemPosition[] = [];
  const decide = (stored: StoredKnowledgeItem[]) => {
    plan = planLoad(items, stored);
    positions = planPositions(items, stored);
    return { positions, newVersions: plan.flatMap((item) => ('newVersion' in item ? item.newVersion : [])) };
  };
  if (write) await repository.saveVersions(LOAD_APPROVER, decide);
  else decide(await repository.findItems());

  const count = (action: ItemPlan['action']) => plan.filter((item) => item.action === action).length;
  print(write ? 'Carga da base: gravação concluída.' : 'Carga da base: SIMULAÇÃO, nada foi gravado.');
  for (const item of plan) {
    const line = describePlan(item);
    if (line) print(line);
  }
  print(
    `Itens no arquivo: ${items.length}. Novos: ${count('create')}. Com versão nova: ${count('update')}. ` +
      `Iguais: ${count('unchanged')}. Conflitos: ${count('conflict')}. Fora do arquivo: ${count('missing')}.`,
  );
  const moved = positions.length - count('create');
  if (moved > 0) print(`Ordem: ${moved} item(ns) mudam de lugar, para ficar como no arquivo.`);
  if (!write && count('update') + positions.length > 0) print('Para gravar, repita o comando com --write.');
  return count('conflict') > 0 ? 1 : 0;
}
