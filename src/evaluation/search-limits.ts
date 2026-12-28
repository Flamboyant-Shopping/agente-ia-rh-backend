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
}

/** A conta dos limites, a mesma para a avaliação e para a prévia de um rascunho */
export function toSearchMetrics(measured: MeasuredQuestion[]): SearchMetrics {
  const withAnswer = measured.filter(({ question }) => question.esperado !== null);
  const withoutAnswer = measured.filter(({ question }) => question.esperado === null);
  const isFirst = ({ question, measure }: MeasuredQuestion) =>
    question.esperado !== null && measure.top[0]?.item.id === question.esperado;
  return {
    withAnswer: withAnswer.length,
    withoutAnswer: withoutAnswer.length,
    firstHits: withAnswer.filter(isFirst).length,
    topThreeHits: withAnswer.filter(({ question, measure }) => measure.top.some(({ item }) => item.id === question.esperado)).length,
    sentToClaude: withAnswer.filter(({ sent }) => sent).length,
    belowThreshold: withoutAnswer.filter(({ measure }) => measure.belowThreshold).length,
    wrongApproved: measured.filter((entry) => entry.measure.decision === 'approved' && !isFirst(entry)).length,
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
