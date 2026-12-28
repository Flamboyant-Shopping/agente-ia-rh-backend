import { z } from 'zod';
import { knowledgeItemSchema } from '../data/loader.js';
import type { PublishedItem, StoredVersion, VersionChange, VersionedItem } from '../database/knowledge.js';
import { fileKnowledge } from './knowledge-base.js';
import { activeOn, fingerprintOf } from './published-knowledge.js';
import { contentHash, toItemData, toVersionContent, type VersionContent } from './version-content.js';

// Regras dos rascunhos, da aprovação e da inativação. Cada decisão roda dentro da transação que grava, com o que está no
// banco naquele momento. Só os comandos usam.

/** Pedido recusado: a mensagem é mostrada a quem rodou o comando, e nada é gravado */
export class CommandRefusal extends Error {}

export interface Draft {
  itemId: string;
  content: VersionContent;
  /** Último dia em que vale (AAAA-MM-DD); null: sem prazo */
  validUntil: string | null;
}

/** O item do base.json, mais o prazo. Campo desconhecido é erro: escrito errado, o público liberaria o item para todos */
const draftSchema = knowledgeItemSchema
  .extend({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use só letras minúsculas sem acento, números e hífen'),
    publico: knowledgeItemSchema.shape.publico.strict(),
    revisadoEm: z.iso.date('use uma data que exista, no formato AAAA-MM-DD'),
    validUntil: z.iso.date('use uma data que exista, no formato AAAA-MM-DD').nullish(),
  })
  .strict();

function assertTopic(topicName: string) {
  const topic = fileKnowledge.topics.find(({ nome }) => nome === topicName);
  if (!topic) throw new CommandRefusal(`O tema "${topicName}" não existe em topics.json.`);
  if (!topic.termos?.length) throw new CommandRefusal(`O tema "${topicName}" não tem termos em topics.json.`);
}

/** Confere o texto de um arquivo de rascunho */
export function parseDraft(text: string): Draft {
  let data: unknown;
  try {
    // O PowerShell grava os arquivos com BOM
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new CommandRefusal('O arquivo do rascunho não é um JSON válido.');
  }
  const result = draftSchema.safeParse(data);
  if (!result.success) throw new CommandRefusal(`O rascunho está fora do formato:\n${z.prettifyError(result.error)}`);
  const { validUntil, ...item } = result.data;
  assertTopic(item.tema);
  return { itemId: item.id, content: toVersionContent(item), validUntil: validUntil ?? null };
}

/** O caminho de volta: uma versão no formato do arquivo de rascunho */
export function toDraftFile(itemId: string, { content, validUntil }: Pick<StoredVersion, 'content' | 'validUntil'>): string {
  return JSON.stringify({ ...toItemData(itemId, content), ...(validUntil && { validUntil }) }, null, 2);
}

export const draftOf = (item?: VersionedItem) => item?.versions.find(({ status }) => status === 'draft');
export const approvedOf = (item?: VersionedItem) => item?.versions.find(({ status }) => status === 'approved');

export function findItem(stored: VersionedItem[], itemId: string): VersionedItem {
  const item = stored.find(({ id }) => id === itemId);
  if (!item) throw new CommandRefusal(`O item ${itemId} não existe no banco.`);
  return item;
}

export function requireDraft(stored: VersionedItem[], itemId: string): StoredVersion {
  const draft = draftOf(findItem(stored, itemId));
  if (!draft) throw new CommandRefusal(`O item ${itemId} não tem rascunho.`);
  return draft;
}

const toPublishedItem = (itemId: string, version: StoredVersion): PublishedItem => ({
  id: itemId,
  versionId: version.id,
  validUntil: version.validUntil,
  contentHash: version.contentHash,
  content: version.content,
});

/** Itens aprovados e no prazo, como a API os lê. Com replacement, o item dela entra com essa versão, e não com a aprovada */
export function publishedOn(stored: VersionedItem[], day: string, replacement?: StoredVersion): PublishedItem[] {
  const published = stored.flatMap((item) => {
    const version = replacement && item.versions.includes(replacement) ? replacement : approvedOf(item);
    return version ? [toPublishedItem(item.id, version)] : [];
  });
  return activeOn(published, day);
}

export const publishedFingerprint = (stored: VersionedItem[], day: string) => fingerprintOf(publishedOn(stored, day));

export function assertInForce({ validUntil }: StoredVersion, day: string) {
  if (validUntil !== null && validUntil < day) {
    throw new CommandRefusal(`O prazo do rascunho terminou em ${validUntil}. Crie outro rascunho, com um prazo novo ou sem prazo.`);
  }
}

export function planDraft(stored: VersionedItem[], { itemId, content, validUntil }: Draft, replaceDraft: boolean) {
  const item = stored.find(({ id }) => id === itemId);
  const draft = draftOf(item);
  if (draft && !replaceDraft) {
    throw new CommandRefusal(
      `O item ${itemId} já tem um rascunho, a versão ${draft.version}. Para apagá-lo e pôr este no lugar, use --replace-draft.`,
    );
  }
  const approved = approvedOf(item);
  if (approved && approved.contentHash === contentHash(content) && approved.validUntil === validUntil) {
    throw new CommandRefusal(`O rascunho é igual à versão aprovada do item ${itemId}, a ${approved.version}.`);
  }
  const otherVersions = (item?.versions ?? []).filter((version) => version !== draft).map(({ version }) => version);
  return {
    action: 'save-draft',
    itemId,
    // Item novo: depois de todos os outros
    ...(!item && { position: Math.max(-1, ...stored.map(({ position }) => position)) + 1 }),
    version: Math.max(0, ...otherVersions) + 1,
    content,
    validUntil,
    ...(draft && { replacedDraftId: draft.id }),
  } satisfies VersionChange;
}

/** Rascunho com o conteúdo e o prazo de uma versão que já saiu */
export function planRestore(stored: VersionedItem[], itemId: string, version: number, replaceDraft: boolean) {
  const old = findItem(stored, itemId).versions.find((candidate) => candidate.version === version);
  if (!old) throw new CommandRefusal(`O item ${itemId} não tem a versão ${version}.`);
  if (old.status !== 'inactive') {
    throw new CommandRefusal(`Só uma versão inativa pode ser devolvida, e a ${version} está como ${STATUS_LABELS[old.status]}.`);
  }
  if (contentHash(old.content) !== old.contentHash) {
    throw new CommandRefusal(`O hash gravado não corresponde ao conteúdo da versão ${version} do item ${itemId}.`);
  }
  assertTopic(old.content.topic);
  return planDraft(stored, { itemId, content: old.content, validUntil: old.validUntil }, replaceDraft);
}

export const STATUS_LABELS = { draft: 'rascunho', approved: 'aprovada', inactive: 'inativa' } as const;

/** O que a prévia mediu: a aprovação só vale para isto */
export interface PreviewedState {
  draft: StoredVersion;
  /** publishedFingerprint da base com que o rascunho foi comparado */
  fingerprint: string;
}

export function planApproval(
  stored: VersionedItem[],
  itemId: string,
  { draft, fingerprint }: PreviewedState,
  names: { writtenBy: string; approvedBy: string; limitOverrideReason: string | null },
  today: string,
) {
  const current = requireDraft(stored, itemId);
  const isSameDraft =
    current.id === draft.id && contentHash(current.content) === draft.contentHash && current.validUntil === draft.validUntil;
  if (!isSameDraft || publishedFingerprint(stored, today) !== fingerprint) {
    throw new CommandRefusal('A base ou o rascunho mudou durante a prévia. Nada foi aprovado: rode o comando de novo.');
  }
  assertInForce(current, today);
  const approved = approvedOf(findItem(stored, itemId));
  return {
    action: 'approve',
    itemId,
    draftId: current.id,
    ...(approved && { replacedVersionId: approved.id }),
    ...names,
  } satisfies VersionChange;
}

/** A versão aprovada de um item que pode ser inativado */
export function requireRemovable(stored: VersionedItem[], itemId: string, today: string): StoredVersion {
  const approved = approvedOf(findItem(stored, itemId));
  if (!approved) throw new CommandRefusal(`O item ${itemId} não tem versão aprovada para inativar.`);
  // A API recusa uma base vazia e ficaria com a anterior, que ainda tem o item
  if (publishedOn(stored, today).every(({ id }) => id === itemId)) {
    throw new CommandRefusal(`O item ${itemId} é o único em vigor: a API não aceita uma base sem nenhum item.`);
  }
  return approved;
}

/** De um item já inativado, a última versão que esteve em vigor */
export function requireRemoved(stored: VersionedItem[], itemId: string): StoredVersion {
  const [last] = findItem(stored, itemId)
    .versions.filter(({ status }) => status === 'inactive')
    .sort((a, b) => (b.inactivatedAt?.getTime() ?? 0) - (a.inactivatedAt?.getTime() ?? 0));
  if (!last) throw new CommandRefusal(`O item ${itemId} nunca esteve em vigor: a base já é medida sem ele.`);
  return last;
}

export function planInactivation(
  stored: VersionedItem[],
  itemId: string,
  /** A versão mostrada e, com a prévia, a base que ela mediu: a inativação só vale para isto */
  expected: { approved: StoredVersion; fingerprint: string | undefined },
  details: { inactivatedBy: string; reason: string; limitOverrideReason: string | null; previewSkipReason: string | null },
  today: string,
) {
  const approved = requireRemovable(stored, itemId, today);
  if (approved.id !== expected.approved.id) {
    throw new CommandRefusal(`A versão aprovada do item ${itemId} mudou durante o comando. Nada foi inativado: rode de novo.`);
  }
  // Sem a prévia, nada foi medido: uma mudança em outro item não impede a emergência
  if (expected.fingerprint !== undefined && publishedFingerprint(stored, today) !== expected.fingerprint) {
    throw new CommandRefusal('A base mudou durante a prévia. Nada foi inativado: rode o comando de novo.');
  }
  return { action: 'inactivate', itemId, versionId: approved.id, ...details } satisfies VersionChange;
}

/** Só apaga o rascunho que foi mostrado */
export function planDiscard(stored: VersionedItem[], itemId: string, shownDraftId: string) {
  const draft = requireDraft(stored, itemId);
  if (draft.id !== shownDraftId) {
    throw new CommandRefusal('O rascunho foi trocado por outro durante o comando. Nada foi apagado: rode de novo.');
  }
  const removesItem = findItem(stored, itemId).versions.length === 1;
  return { action: 'discard-draft', itemId, draftId: draft.id, removesItem } satisfies VersionChange;
}

/** Texto obrigatório de uma opção, sem espaços a mais */
export function requiredText(value: string, label: string): string {
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) throw new CommandRefusal(`Informe ${label}.`);
  return text;
}

/** Sem acento e sem diferença de maiúsculas: "José Silva" e "jose silva" são a mesma pessoa */
const nameKey = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function assertDifferentPeople(writtenBy: string, approvedBy: string) {
  if (nameKey(writtenBy) === nameKey(approvedBy)) {
    throw new CommandRefusal('Quem escreveu e quem aprovou precisam ser pessoas diferentes.');
  }
}
