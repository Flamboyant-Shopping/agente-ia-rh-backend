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
