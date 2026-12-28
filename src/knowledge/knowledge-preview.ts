import type { PublishedItem, PublishedKnowledgeRepository, StoredVersion, VersionedItem } from '../database/knowledge.js';
import { findEmployee, parseKnowledge } from '../data/loader.js';
import {
  checkSearchLimits,
  gotWorse,
  toSearchMetrics,
  type LimitCheck,
  type MeasuredQuestion,
} from '../evaluation/search-limits.js';
import { createSearchMeasurer, type SearchDecision, type SearchMeasure, type SearchQuestion } from '../evaluation/search-measure.js';
import * as conversation from '../pipeline/conversation.js';
import { normalizeText } from '../pipeline/normalize.js';
import * as search from '../pipeline/search.js';
import { createRetriever, TfidfRetriever, type Retriever } from '../rag/retriever.js';
import { fileKnowledge } from './knowledge-base.js';
import {
  approvedOf,
  assertInForce,
  findItem,
  publishedFingerprint,
  publishedOn,
  requireDraft,
  requireRemovable,
  requireRemoved,
  toDraftFile,
  type PreviewedState,
} from './knowledge-versions.js';
import { toKnowledgeData } from './published-knowledge.js';
import { createReadOnlyEmbedder } from './stored-embeddings.js';
import { buildTopicKeywords } from './topic-keywords.js';
import { compareContent } from './version-content.js';

// Prévia de um rascunho ou da retirada de um item: o que muda nas 94 perguntas da avaliação, com a base em vigor e com a que
// resultaria. Só lê: nem os vetores do rascunho são gravados. Sempre com a busca híbrida, a dos limites.

/** Diferença de similaridade menor que esta é variação do modelo, e não mudança */
const SCORE_TOLERANCE = 1e-4;

const DECISION_LABELS: Record<SearchDecision, string> = {
  approved: 'resposta pronta',
  generated: 'vai para o Claude',
  uncertain: 'sem certeza',
};

export interface Preview extends PreviewedState {
  /** Limites que a base com o rascunho descumpriria */
  unmetLimits: LimitCheck[];
}

export interface RemovalPreview {
  /** Versão que sairia */
  approved: StoredVersion;
  /** publishedFingerprint da base de que o item sairia */
  fingerprint: string;
  /** Limites que a base sem o item descumpriria */
  unmetLimits: LimitCheck[];
}

async function measureBase(
  repository: PublishedKnowledgeRepository,
  published: PublishedItem[],
  questions: SearchQuestion[],
): Promise<MeasuredQuestion[]> {
  const { measure, isRelevant } = createSearchMeasurer(
    { ...search, ...conversation, findEmployee, normalizeText },
    buildTopicKeywords(fileKnowledge.topics),
  );
  // Nenhum item em vigor: é o caso do primeiro item de um banco vazio
  let retriever: Retriever = new TfidfRetriever([]);
  if (published.length > 0) {
    const data = toKnowledgeData(published);
    const { items } = parseKnowledge(data.items, data.topics);
    retriever = await createRetriever('hibrido', { info: () => {} }, items, createReadOnlyEmbedder(repository, published));
  }
  const ids = new Set(published.map(({ id }) => id));
  const measured: MeasuredQuestion[] = [];
  for (const question of questions) {
    const result = await measure(retriever, question);
    const sent = result.top.some((entry) => entry.item.id === question.esperado && isRelevant(retriever, entry));
    const expectedItemMissing = question.esperado !== null && !ids.has(question.esperado);
    measured.push({ question, measure: result, sent, expectedItemMissing });
  }
  return measured;
}

/** Tudo o que os limites veem: duas perguntas com a mesma descrição contam do mesmo jeito para a mesma base */
function describe({ question: { esperado }, measure: { top, decision, usedPrevious, belowThreshold }, sent }: MeasuredQuestion) {
  const isFoundButNotSent = !sent && top.some(({ item }) => item.id === esperado);
  return [
    DECISION_LABELS[decision],
    ...(decision === 'uncertain' && !belowThreshold ? [', acima do limiar'] : []),
    ...(usedPrevious ? [', com a pergunta anterior'] : []),
    `; ${top.map(({ item }) => item.id).join(', ') || 'nenhum item'}`,
    ...(isFoundButNotSent ? ['; o item certo não seria enviado ao Claude'] : []),
  ].join('');
}

/** Pergunta cujo item esperado não está na base: só "sem certeza" é certo */
function describeWithoutItem({ measure: { decision, top } }: MeasuredQuestion) {
  if (decision === 'uncertain') return 'certo, sem certeza';
  if (decision === 'generated') return 'ERRADO, iria para o Claude com outro item';
  return `ERRO GRAVE, resposta pronta com ${top[0].item.id}`;
}

const hasOtherScores = (a: SearchMeasure, b: SearchMeasure) =>
  a.top.some(({ score }, index) => Math.abs(score - (b.top[index]?.score ?? 0)) > SCORE_TOLERANCE);

/** O rascunho e o que ele muda em relação à versão aprovada */
export function printDraft(stored: VersionedItem[], itemId: string, print: (line: string) => void) {
  const draft = requireDraft(stored, itemId);
  const approved = approvedOf(findItem(stored, itemId));
  if (!approved) {
    print(`Rascunho da versão ${draft.version} do item ${itemId}, que não tem versão aprovada:`);
    print(toDraftFile(itemId, draft));
    return;
  }
  print(`Rascunho da versão ${draft.version} do item ${itemId}, comparado com a versão ${approved.version}, a aprovada:`);
  const differences = compareContent(approved.content, draft.content).map(({ field, inFile, inDatabase }) => ({
    field,
    before: inFile,
    after: inDatabase,
  }));
  if (approved.validUntil !== draft.validUntil) {
    differences.push({ field: 'validUntil', before: approved.validUntil, after: draft.validUntil });
  }
  for (const { field, before, after } of differences) {
    print(`- ${field}`);
    print(`    era:   ${JSON.stringify(before)}`);
    print(`    agora: ${JSON.stringify(after)}`);
  }
}

/** Como a prévia chama cada base e o que diz de um limite descumprido */
interface PreviewWording {
  current: string;
  next: string;
  unmet: string;
}

const PLANNED_CHANGE: PreviewWording = {
  current: 'base atual',
  next: 'nova base',
  unmet: 'a mudança só é aceita com --override-limits e o motivo',
};

const DONE_REMOVAL: PreviewWording = {
  current: 'base com o item',
  next: 'base atual',
  unmet: 'a base em uso já está assim, e as próximas aprovações também vão pedir --override-limits',
};

/** Mede as perguntas nas duas bases, mostra o que muda e devolve os limites que a segunda descumpre */
async function compareBases(
  repository: PublishedKnowledgeRepository,
  { current: currentItems, next: nextItems }: { current: PublishedItem[]; next: PublishedItem[] },
  questions: SearchQuestion[],
  print: (line: string) => void,
  wording = PLANNED_CHANGE,
): Promise<LimitCheck[]> {
  const current = await measureBase(repository, currentItems, questions);
  const next = await measureBase(repository, nextItems, questions);

  const compared = current.map((before, index) => {
    const after = next[index];
    const [was, is] = [describe(before), describe(after)];
    const isWorse = gotWorse(before, after);
    return { before, after, was, is, isWorse, hasChanged: was !== is || isWorse };
  });
  type Compared = (typeof compared)[number];
  const printQuestions = (title: string, entries: Compared[], labelOf: (entry: Compared) => string) => {
    if (entries.length === 0) return;
    print('');
    print(`${title} (${entries.length}):`);
    for (const entry of entries) {
      const { id, pergunta } = entry.after.question;
      print(`- ${id} "${pergunta}" ${labelOf(entry)}`);
      print(`    era:   ${entry.was}`);
      print(`    agora: ${entry.is}`);
    }
  };

  const changed = compared.filter(({ hasChanged }) => hasChanged);
  const onlyScores = compared.filter(
    ({ before, after, hasChanged }) => !hasChanged && hasOtherScores(before.measure, after.measure),
  ).length;
  print('');
  print(
    `Perguntas da avaliação: ${questions.length}. Mudaram: ${changed.length}. Pioraram: ${changed.filter(({ isWorse }) => isWorse).length}. ` +
      `Mudaram só na similaridade: ${onlyScores}.`,
  );
  // Todas as que esperavam um item fora da base nova, mesmo sem mudança: o resultado certo delas é outro
  printQuestions(
    `Perguntas que esperavam um item fora da ${wording.next}, em que o certo é "sem certeza"`,
    compared.filter(({ after }) => after.expectedItemMissing),
    ({ after }) => `(esperava: ${after.question.esperado}): ${describeWithoutItem(after)}`,
  );
  const others = changed.filter(({ after }) => !after.expectedItemMissing);
  const expectedLabel = ({ after }: Compared) => `(esperado: ${after.question.esperado ?? 'sem certeza'})`;
  printQuestions('Outras perguntas que pioraram', others.filter(({ isWorse }) => isWorse), expectedLabel);
  printQuestions('Outras perguntas que mudaram', others.filter(({ isWorse }) => !isWorse), expectedLabel);

  const currentLimits = checkSearchLimits(toSearchMetrics(current));
  const nextLimits = checkSearchLimits(toSearchMetrics(next));
  print('');
  print(`Limites da busca (${wording.current} → ${wording.next}):`);
  nextLimits.forEach(({ label, required, actual, passed }, index) => {
    print(`- ${label}: ${currentLimits[index].actual} → ${actual}, limite ${required}: ${passed ? 'cumprido' : 'DESCUMPRIDO'}`);
  });
  const unmetLimits = nextLimits.filter(({ passed }) => !passed);
  print(
    unmetLimits.length === 0
      ? `Nenhum limite seria descumprido com a ${wording.next}.`
      : `${unmetLimits.length} limite(s) descumprido(s): ${wording.unmet}.`,
  );
  return unmetLimits;
}

/** Mostra a prévia da base sem o item e devolve o que a inativação precisa conferir */
export async function runRemovalPreview(
  repository: PublishedKnowledgeRepository,
  stored: VersionedItem[],
  itemId: string,
  questions: SearchQuestion[],
  today: string,
  print: (line: string) => void,
): Promise<RemovalPreview> {
  const approved = requireRemovable(stored, itemId, today);
  print(`Base sem o item ${itemId}, que hoje tem a versão ${approved.version} aprovada: "${approved.content.mainQuestion}"`);
  const current = publishedOn(stored, today);
  const next = current.filter(({ id }) => id !== itemId);
  const unmetLimits = await compareBases(repository, { current, next }, questions, print);
  return { approved, fingerprint: publishedFingerprint(stored, today), unmetLimits };
}

/** Item já inativado: mede a base em uso e a compara com a que teria a última versão dele em vigor */
export async function runRemovedPreview(
  repository: PublishedKnowledgeRepository,
  stored: VersionedItem[],
  itemId: string,
  questions: SearchQuestion[],
  today: string,
  print: (line: string) => void,
): Promise<{ unmetLimits: LimitCheck[] }> {
  const removed = requireRemoved(stored, itemId);
  print(`O item ${itemId} já está inativo. A base atual, sem ele, é comparada com a que teria a versão ${removed.version}, a última em vigor:`);
  print(`"${removed.content.mainQuestion}"`);
  if (removed.validUntil !== null && removed.validUntil < today) {
    print(`O prazo dessa versão terminou em ${removed.validUntil}: ela não estaria em uso, e as duas bases são iguais.`);
  }
  const bases = { current: publishedOn(stored, today, removed), next: publishedOn(stored, today) };
  return { unmetLimits: await compareBases(repository, bases, questions, print, DONE_REMOVAL) };
}

/** Mostra a prévia do rascunho e devolve o que a aprovação precisa conferir */
export async function runPreview(
  repository: PublishedKnowledgeRepository,
  stored: VersionedItem[],
  itemId: string,
  questions: SearchQuestion[],
  today: string,
  print: (line: string) => void,
): Promise<Preview> {
  const draft = requireDraft(stored, itemId);
  assertInForce(draft, today);
  printDraft(stored, itemId, print);
  const bases = { current: publishedOn(stored, today), next: publishedOn(stored, today, draft) };
  const unmetLimits = await compareBases(repository, bases, questions, print);
  return { draft, fingerprint: publishedFingerprint(stored, today), unmetLimits };
}
