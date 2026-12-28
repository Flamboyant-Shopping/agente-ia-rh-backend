import type { SearchMeasure, SearchQuestion } from './search-measure.js';

// Limites da avaliação da busca, na busca híbrida: o resultado registrado em docs/avaliacao/linha-de-base-busca.md.
// Nunca baixar um limite para fazer a avaliação passar.

export interface SearchMetrics {
  /** Perguntas com resposta na base */
  withAnswer: number;
  /** Perguntas sem resposta na base */
  withoutAnswer: number;
  firstHits: number;
  topThreeHits: number;
  /** O item certo está entre os trechos que o Claude receberia */
  sentToClaude: number;
  /** Sem resposta na base e abaixo do limiar de geração */
  belowThreshold: number;
  /** Respostas prontas (camada 6) com o item errado */
  wrongApproved: number;
}

/** Uma pergunta medida */
export interface MeasuredQuestion {
  question: SearchQuestion;
  measure: SearchMeasure;
  /** O item certo está entre os 3 primeiros marcados como relevantes */
  sent: boolean;
  /**
   * O item esperado não está na base medida (só na prévia, com um item retirado). O certo passa a ser "sem certeza", que
   * conta como acerto nos limites do item certo; qualquer outra decisão conta como erro
   */
  expectedItemMissing?: boolean;
}

/** O que cada limite conta em uma pergunta */
interface QuestionOutcome {
  firstHit: boolean;
  topThreeHit: boolean;
  sentToClaude: boolean;
  belowThreshold: boolean;
  wrongApproved: boolean;
}

function outcomeOf({ question: { esperado }, measure, sent, expectedItemMissing = false }: MeasuredQuestion): QuestionOutcome {
  const { top, decision } = measure;
  const isExpected = (id?: string) => esperado !== null && id === esperado;
  const isRightlyUncertain = expectedItemMissing && decision === 'uncertain';
  const isFirst = isExpected(top[0]?.item.id);
  return {
    firstHit: isFirst || isRightlyUncertain,
    topThreeHit: top.some(({ item }) => isExpected(item.id)) || isRightlyUncertain,
    sentToClaude: (esperado !== null && sent) || isRightlyUncertain,
    belowThreshold: esperado === null && measure.belowThreshold,
    wrongApproved: decision === 'approved' && !isFirst,
  };
}

/** A pergunta deixou de contar a favor de algum limite, ou passou a ter resposta pronta com o item errado */
export function gotWorse(before: MeasuredQuestion, after: MeasuredQuestion): boolean {
  const [was, is] = [outcomeOf(before), outcomeOf(after)];
  return (
    (was.firstHit && !is.firstHit) ||
    (was.topThreeHit && !is.topThreeHit) ||
    (was.sentToClaude && !is.sentToClaude) ||
    (was.belowThreshold && !is.belowThreshold) ||
    (!was.wrongApproved && is.wrongApproved)
  );
}

/** A conta dos limites, a mesma para a avaliação e para a prévia */
export function toSearchMetrics(measured: MeasuredQuestion[]): SearchMetrics {
  const outcomes = measured.map(outcomeOf);
  const count = (key: keyof QuestionOutcome) => outcomes.filter((outcome) => outcome[key]).length;
  const withoutAnswer = measured.filter(({ question }) => question.esperado === null).length;
  return {
    withAnswer: measured.length - withoutAnswer,
    withoutAnswer,
    firstHits: count('firstHit'),
    topThreeHits: count('topThreeHit'),
    sentToClaude: count('sentToClaude'),
    belowThreshold: count('belowThreshold'),
    wrongApproved: count('wrongApproved'),
  };
}

export interface LimitCheck {
  label: string;
  required: string;
  actual: string;
  passed: boolean;
}

const WITH_ANSWER = 75;
const WITHOUT_ANSWER = 19;

/** O total também conta: com o conjunto de perguntas alterado, os limites precisam ser revistos */
function atLeast(label: string, actual: number, minimum: number, total: number, expectedTotal: number): LimitCheck {
  return {
    label,
    required: `≥ ${minimum}/${expectedTotal}`,
    actual: `${actual}/${total}`,
    passed: total === expectedTotal && actual >= minimum,
  };
}

export function checkSearchLimits(metrics: SearchMetrics): LimitCheck[] {
  const { withAnswer, withoutAnswer, firstHits, topThreeHits, sentToClaude, belowThreshold, wrongApproved } = metrics;
  return [
    atLeast('Item certo no primeiro resultado', firstHits, 71, withAnswer, WITH_ANSWER),
    atLeast('Item certo nos três primeiros', topThreeHits, 74, withAnswer, WITH_ANSWER),
    atLeast('Item certo enviado ao Claude', sentToClaude, 73, withAnswer, WITH_ANSWER),
    atLeast('Sem resposta, abaixo do limiar', belowThreshold, 9, withoutAnswer, WITHOUT_ANSWER),
    {
      label: 'Resposta pronta com o item errado',
      required: '0',
      actual: String(wrongApproved),
      passed: wrongApproved === 0,
    },
  ];
}
