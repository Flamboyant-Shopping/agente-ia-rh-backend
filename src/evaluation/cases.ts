import { messages } from '../pipeline/messages.js';
import type { ChatOutput } from '../pipeline/pipeline.js';
import { normalizeText } from '../pipeline/normalize.js';

// Casos vistos no servidor, conferidos com regras fixas. Ficam fora de test/evaluation/perguntas.json para não mudar os
// totais dos limites da busca. Caso com knownFailure aparece no relatório, mas não reprova: ao corrigir, tirar a marca.

/** Regra sobre o texto normalizado (minúsculas, sem acentos nem pontuação) */
export interface TextRule {
  description: string;
  pattern: RegExp;
  /** Só nas regras do que não pode aparecer: a frase que casa com isto é permitida */
  unless?: RegExp;
}

export interface EvaluationCase {
  id: string;
  employeeId: string;
  question: string;
  /** Pergunta enviada antes, na mesma conversa */
  previous?: string;
  /** Motivo da falha conhecida */
  knownFailure?: string;
}

export interface TextCase extends EvaluationCase {
  /** O que a resposta inteira precisa ter */
  required: TextRule[];
  /** O que nenhuma frase da resposta pode ter */
  forbidden: TextRule[];
}

/** Assunto novo, sem conteúdo na base: não pode ser juntado à pergunta anterior nem respondido com o item dela */
export const UNRELATED_QUESTION_CASES: EvaluationCase[] = [
  {
    id: 'C01',
    employeeId: 'bruno',
    previous: 'qual o valor do vale?',
    question: 'como funciona a PLR?',
  },
  {
    id: 'C02',
    employeeId: 'bruno',
    previous: 'qual o valor do vale?',
    question: 'tem auxílio creche?',
  },
];

const FULL_VALUE = '(?:integral|cheio|completo|inteiro)';
const NEXT_MONTH = '(?:mes seguinte|proximo mes|mes que vem)';
const ENTERED = '(?:entrou|foi admitid[oa]|comecou|chegou)';
const AFTER = 'depois|apos';
const BEFORE = 'antes';

/** Frase que só explica a regra para outra situação ("se você tivesse entrado antes", "quem entra antes") ou a nega */
function aboutOtherCases(when: string): RegExp {
  return new RegExp(
    [
      `\\b(?:se|caso)(?: voce)?(?: (?:tiver|for|foi))? (?:entrar|entrou|entre|entrado|admitid[oa]|comecar|comecou|comecado) (?:${when})\\b`,
      '\\bse (?:voce )?(?:tivesse|entrasse|fosse|comecasse)\\b',
      `\\b(?:quem|colaboradores que|pessoas que)\\b.{0,30}\\b(?:${when})\\b`,
      `\\bnao (?:${when})\\b`,
      '\\bnao (?:se aplica|e o seu caso)\\b',
      '\\bnao (?:recebe|vai receber|recebera|receberia)\\b(?:(?! mas ).){0,60}\\bjunt',
    ].join('|'),
  );
}

/** "você entrou ... antes da compra", sem a palavra contrária no meio */
function claimsAdmission(when: string, opposite: string): RegExp {
  return new RegExp(
    `\\b${ENTERED}\\b(?:(?! (?:${opposite}) ).){0,40}\\b(?:${when})(?: \\w+)? (?:data d[ae] )?(?:compra|dia 15)\\b`,
  );
}

const EARLY_ADMISSION_APPLIED: TextRule[] = [
  {
    description: 'diz que a pessoa entrou antes da compra',
    pattern: claimsAdmission(BEFORE, AFTER),
    unless: aboutOtherCases(BEFORE),
  },
];

const LATE_ADMISSION_EXPLAINED: TextRule[] = [
  { description: 'citar o valor proporcional', pattern: /\bproporcional\b/ },
  { description: 'citar o valor integral', pattern: new RegExp(`\\b${FULL_VALUE}\\b`) },
  { description: 'citar o mês seguinte', pattern: new RegExp(`\\b${NEXT_MONTH}\\b`) },
];

const admissionCase = (day: number): EvaluationCase => ({
  id: `D${day}`,
  employeeId: 'bruno',
  question: `Entrei no dia ${day}. Quando vou receber o valor cheio?`,
});

/** Entrada até o dia 15: texto fixo, sem chamar o Claude (src/pipeline/admission-rule.ts) */
export const EARLY_ADMISSION_CASES: EvaluationCase[] = [
  admissionCase(10),
  admissionCase(14),
  admissionCase(15),
  { id: 'A01', employeeId: 'bruno', question: 'Comecei em 10/12. Quando vou receber o valor cheio?' },
  {
    id: 'A02',
    employeeId: 'bruno',
    previous: admissionCase(10).question,
    question: 'como falei, nesse caso quanto seria?',
  },
  { id: 'A03', employeeId: 'bruno', previous: admissionCase(10).question, question: 'e quanto eu recebo no primeiro mês?' },
];

/** Cita um dia, mas não a entrada da pessoa: não pode receber o texto fixo da admissão */
export const NOT_ADMISSION_CASES: EvaluationCase[] = [
  { id: 'N01', employeeId: 'bruno', question: 'O vale cai no dia 10?' },
];

/** Do dia 16 em diante, o Claude aplica a regra de quem entrou depois da compra */
export const LATE_ADMISSION_CASES: TextCase[] = [
  { ...admissionCase(16), required: LATE_ADMISSION_EXPLAINED, forbidden: EARLY_ADMISSION_APPLIED },
  { ...admissionCase(20), required: LATE_ADMISSION_EXPLAINED, forbidden: EARLY_ADMISSION_APPLIED },
];

const toSentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map(normalizeText).filter(Boolean);

/** Problemas do texto pelas regras do caso; vazio quando está certo */
export function checkText(reply: string, { required, forbidden }: Pick<TextCase, 'required' | 'forbidden'>): string[] {
  const text = normalizeText(reply);
  const sentences = toSentences(reply);
  return [
    ...required.filter(({ pattern }) => !pattern.test(text)).map(({ description }) => `faltou ${description}`),
    ...forbidden
      .filter(({ pattern, unless }) => sentences.some((sentence) => pattern.test(sentence) && !unless?.test(sentence)))
      .map(({ description }) => description),
  ];
}

/** Problemas de um assunto sem conteúdo na base: o certo é a camada 8, sem item e sem juntar a pergunta anterior */
export function checkUnrelatedQuestion(
  output: Pick<ChatOutput, 'camada' | 'itensUsados' | 'perguntaReescrita'>,
): string[] {
  const usedIds = (output.itensUsados ?? []).map(({ id }) => id);
  return [
    ...(output.camada === 8 ? [] : [`respondeu na camada ${output.camada}`]),
    ...(usedIds.length > 0 ? [`usou ${usedIds.join(', ')}`] : []),
    ...(output.perguntaReescrita ? [`juntou a pergunta anterior: "${output.perguntaReescrita}"`] : []),
  ];
}

/** Problemas de uma admissão até o dia 15: o certo é o texto fixo, sozinho e sem chamada nenhuma ao Claude */
export function checkEarlyAdmission(output: Pick<ChatOutput, 'respostas' | 'llm' | 'llmUsada'>): string[] {
  const isFixedText = output.respostas.length === 1 && output.respostas[0] === messages.earlyAdmission;
  return [
    ...(isFixedText ? [] : ['não respondeu com o texto fixo da admissão']),
    ...(output.llmUsada || (output.llm.chamadas ?? []).length > 0 ? ['chamou o Claude ou o roteirizado'] : []),
  ];
}

export function checkNotAdmission(output: Pick<ChatOutput, 'respostas'>): string[] {
  return output.respostas.some((reply) => reply.includes(messages.earlyAdmission))
    ? ['respondeu com o texto fixo da admissão']
    : [];
}

export interface CaseRun {
  layer: number;
  reply: string;
  problems: string[];
}

/** not-measured: nenhuma repetição válida. fixed: falha conhecida que acertou todas */
export type CaseStatus = 'passed' | 'failed' | 'known-failure' | 'fixed' | 'not-measured';

export interface CaseReport {
  evaluationCase: EvaluationCase;
  runs: CaseRun[];
  status: CaseStatus;
}

export function reportCase(evaluationCase: EvaluationCase, runs: CaseRun[]): CaseReport {
  const isKnown = evaluationCase.knownFailure !== undefined;
  const hasProblem = runs.some(({ problems }) => problems.length > 0);
  let status: CaseStatus;
  if (runs.length === 0) status = 'not-measured';
  else if (hasProblem) status = isKnown ? 'known-failure' : 'failed';
  else status = isKnown ? 'fixed' : 'passed';
  return { evaluationCase, runs, status };
}

/** Só estas situações reprovam a avaliação */
export const isBlocking = ({ status }: CaseReport) => status === 'failed' || status === 'not-measured';

const STATUS_LABELS: Record<CaseStatus, string> = {
  passed: 'acertou',
  failed: 'ERROU',
  'known-failure': 'falha conhecida',
  fixed: 'PASSOU A ACERTAR',
  'not-measured': 'NÃO MEDIDO',
};

const toCell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** Tabela dos casos, avisos das falhas conhecidas que passaram a acertar e textos com problema */
export function formatCases(reports: CaseReport[]): string[] {
  const lines = [
    '| ID | Pergunta | Anterior | Acertos | Camadas | Situação |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const { evaluationCase, runs, status } of reports) {
    const passed = runs.filter(({ problems }) => problems.length === 0).length;
    const layers = [...new Set(runs.map(({ layer }) => layer))].sort().join(', ') || '-';
    lines.push(
      `| ${evaluationCase.id} | ${toCell(evaluationCase.question)} | ${toCell(evaluationCase.previous ?? '-')} | ${passed}/${runs.length} | ${layers} | ${STATUS_LABELS[status]} |`,
    );
  }
  lines.push('');
  for (const { evaluationCase, runs, status } of reports) {
    if (status !== 'fixed') continue;
    lines.push(
      `**Aviso:** ${evaluationCase.id} era falha conhecida e acertou ${runs.length} de ${runs.length}. Se a correção já foi feita, tire o knownFailure dele em src/evaluation/cases.ts.`,
      '',
    );
  }
  for (const { evaluationCase, runs } of reports) {
    const failures = runs.filter(({ problems }) => problems.length > 0);
    if (failures.length === 0) continue;
    const reason = evaluationCase.knownFailure ? ` (falha conhecida: ${evaluationCase.knownFailure})` : '';
    lines.push(`**${evaluationCase.id}**${reason}:`, '');
    for (const { layer, reply, problems } of failures) {
      lines.push(`- Camada ${layer}, ${toCell(problems.join('; '))}. Resposta: ${toCell(reply)}`);
    }
    lines.push('');
  }
  return lines;
}
