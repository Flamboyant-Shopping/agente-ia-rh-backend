import type { RetrieverName } from '../rag/retriever.js';
import type { SearchDecision, SearchMeasure } from './search-measure.js';

// Referência da busca congelada: o resultado de cada pergunta nos três modos, gravado em REFERENCE_PATH.
// avaliar:busca reprova se algo mudar. Nunca gravar de novo só para a avaliação passar.

export const REFERENCE_PATH = 'test/evaluation/search-reference.json';
export const RETRIEVER_NAMES = ['hibrido', 'tfidf', 'embeddings'] as const satisfies readonly RetrieverName[];

export interface SearchOutcome {
  /** Id do item no 1º lugar; null sem nenhum item liberado */
  first: string | null;
  score: number;
  decision: SearchDecision;
  usedPrevious: boolean;
}

/** Resultado de cada pergunta, por id e por modo */
export type SearchOutcomes = Record<string, Partial<Record<RetrieverName, SearchOutcome>>>;

export interface SearchReference {
  embeddingsModel: string;
  questions: SearchOutcomes;
}

/** Diferença aceita na similaridade. Os vetores do modelo podem variar nas últimas casas entre execuções */
const SCORE_TOLERANCE: Record<RetrieverName, number> = { hibrido: 1e-9, tfidf: 1e-9, embeddings: 1e-4 };

export function toOutcome({ top, decision, usedPrevious }: SearchMeasure): SearchOutcome {
  return { first: top[0]?.item.id ?? null, score: top[0]?.score ?? 0, decision, usedPrevious };
}

const describe = ({ first, score, decision, usedPrevious }: SearchOutcome) =>
  `${first ?? 'nenhum item'}, ${score}, ${decision}${usedPrevious ? ', com a pergunta anterior' : ''}`;

function isSame(name: RetrieverName, expected: SearchOutcome, actual: SearchOutcome): boolean {
  return (
    expected.first === actual.first &&
    expected.decision === actual.decision &&
    expected.usedPrevious === actual.usedPrevious &&
    // Escrito assim para um valor que não é número também reprovar
    Math.abs(expected.score - actual.score) <= SCORE_TOLERANCE[name]
  );
}

/** Tudo o que mudou em relação à referência, inclusive pergunta ou modo que falta de um dos lados; vazio quando é igual */
export function compareWithReference(reference: SearchReference, current: SearchReference): string[] {
  const differences: string[] = [];
  if (reference.embeddingsModel !== current.embeddingsModel) {
    differences.push(`modelo de embeddings: era ${reference.embeddingsModel}, agora é ${current.embeddingsModel}`);
  }
  for (const id of new Set([...Object.keys(reference.questions), ...Object.keys(current.questions)])) {
    for (const name of RETRIEVER_NAMES) {
      const expected = reference.questions[id]?.[name];
      const actual = current.questions[id]?.[name];
      if (!expected) differences.push(`${id} (${name}): não está na referência`);
      else if (!actual) differences.push(`${id} (${name}): está na referência, mas não foi medida`);
      else if (!isSame(name, expected, actual)) {
        differences.push(`${id} (${name}): era ${describe(expected)}; agora é ${describe(actual)}`);
      }
    }
  }
  return differences;
}
