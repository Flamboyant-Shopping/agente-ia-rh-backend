import type { PublishedItem, PublishedKnowledgeRepository, VersionedItem } from '../database/knowledge.js';
import { findEmployee, parseKnowledge } from '../data/loader.js';
import { checkSearchLimits, toSearchMetrics, type LimitCheck, type MeasuredQuestion } from '../evaluation/search-limits.js';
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
  toDraftFile,
  type PreviewedState,
} from './knowledge-versions.js';
import { toKnowledgeData } from './published-knowledge.js';
import { createReadOnlyEmbedder } from './stored-embeddings.js';
import { buildTopicKeywords } from './topic-keywords.js';
import { compareContent } from './version-content.js';

// Prévia de um rascunho: o que muda no item e nas 94 perguntas da avaliação, com a base em vigor e com a que resultaria da
// aprovação. Só lê: nem os vetores do rascunho são gravados. Sempre com a busca híbrida, a dos limites.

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
  const measured: MeasuredQuestion[] = [];
  for (const question of questions) {
    const result = await measure(retriever, question);
    const sent = result.top.some((entry) => entry.item.id === question.esperado && isRelevant(retriever, entry));
    measured.push({ question, measure: result, sent });
  }
  return measured;
}

const describe = ({ top, decision, usedPrevious }: SearchMeasure) =>
  `${DECISION_LABELS[decision]}${usedPrevious ? ', com a pergunta anterior' : ''}; ${top.map(({ item }) => item.id).join(', ') || 'nenhum item'}`;

const hasOtherScores = (a: SearchMeasure, b: SearchMeasure) =>
  a.top.some(({ score }, index) => Math.abs(score - (b.top[index]?.score ?? 0)) > SCORE_TOLERANCE);

function printContentChanges(stored: VersionedItem[], itemId: string, print: (line: string) => void) {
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

/** Mostra a prévia e devolve o que a aprovação precisa conferir */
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
  printContentChanges(stored, itemId, print);

  const current = await measureBase(repository, publishedOn(stored, today), questions);
  const next = await measureBase(repository, publishedOn(stored, today, draft), questions);

  const changed = current.flatMap((before, index) => {
    const [was, is] = [describe(before.measure), describe(next[index].measure)];
    return was === is ? [] : [{ question: before.question, was, is }];
  });
  const onlyScores = current.filter(
    (before, index) =>
      describe(before.measure) === describe(next[index].measure) && hasOtherScores(before.measure, next[index].measure),
  ).length;
  print('');
  print(`Perguntas da avaliação: ${questions.length}. Mudaram: ${changed.length}. Mudaram só na similaridade: ${onlyScores}.`);
  for (const { question, was, is } of changed) {
    print(`- ${question.id} "${question.pergunta}" (esperado: ${question.esperado ?? 'sem certeza'})`);
    print(`    era:   ${was}`);
    print(`    agora: ${is}`);
  }

  const currentLimits = checkSearchLimits(toSearchMetrics(current));
  const nextLimits = checkSearchLimits(toSearchMetrics(next));
  print('');
  print('Limites da busca (base atual → base com o rascunho):');
  nextLimits.forEach(({ label, required, actual, passed }, index) => {
    print(`- ${label}: ${currentLimits[index].actual} → ${actual}, limite ${required}: ${passed ? 'cumprido' : 'DESCUMPRIDO'}`);
  });
  const unmetLimits = nextLimits.filter(({ passed }) => !passed);
  print(
    unmetLimits.length === 0
      ? 'Nenhum limite seria descumprido.'
      : `${unmetLimits.length} limite(s) descumprido(s): a aprovação só é aceita com --override-limits e o motivo.`,
  );
  return { draft, fingerprint: publishedFingerprint(stored, today), unmetLimits };
}
