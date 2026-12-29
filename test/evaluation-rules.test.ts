import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import {
  checkEarlyAdmission,
  checkLateAdmission,
  checkNotAdmission,
  checkUnrelatedQuestion,
  EARLY_ADMISSION_CASES,
  formatCases,
  isBlocking,
  LATE_ADMISSION_CASES,
  NOT_ADMISSION_CASES,
  reportCase,
  UNRELATED_QUESTION_CASES,
} from '../src/evaluation/cases.js';
import { CostGuard, maxCallsFor, maxCallUsd, parseClaudeRunOptions, typicalCallUsd } from '../src/evaluation/claude-run.js';
import { assertNoDatabase, isolateEnvironment } from '../src/evaluation/isolation.js';
import {
  checkSearchLimits,
  gotWorse,
  toSearchMetrics,
  type MeasuredQuestion,
  type SearchMetrics,
} from '../src/evaluation/search-limits.js';
import type { SearchDecision } from '../src/evaluation/search-measure.js';
import { messages } from '../src/pipeline/messages.js';

// Regras das avaliações, sem rodar nenhuma: sem Claude, sem banco e sem o modelo de embeddings

const readFile = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('limites da busca', () => {
  const baseline: SearchMetrics = {
    withAnswer: 75,
    withoutAnswer: 19,
    firstHits: 71,
    topThreeHits: 74,
    sentToClaude: 73,
    belowThreshold: 9,
    wrongApproved: 0,
  };
  const failures = (change: Partial<SearchMetrics>) =>
    checkSearchLimits({ ...baseline, ...change }).filter(({ passed }) => !passed).length;

  const measured = (esperado: string | null, ids: string[], decision: SearchDecision, sent = false) =>
    ({
      question: { esperado },
      measure: { top: ids.map((id) => ({ item: { id } })), decision, belowThreshold: decision === 'uncertain' },
      sent,
    }) as MeasuredQuestion;
  /** Pergunta que esperava um item que saiu da base */
  const orphan = (ids: string[], decision: SearchDecision): MeasuredQuestion => ({
    ...measured('a', ids, decision),
    expectedItemMissing: true,
  });

  it('com o item esperado fora da base, só "sem certeza" é acerto, e resposta pronta é sempre limite descumprido', () => {
    const hits = (entry: MeasuredQuestion) => {
      const { withAnswer, firstHits, topThreeHits, sentToClaude, wrongApproved } = toSearchMetrics([entry]);
      return { withAnswer, firstHits, topThreeHits, sentToClaude, wrongApproved };
    };
    const missed = { withAnswer: 1, firstHits: 0, topThreeHits: 0, sentToClaude: 0, wrongApproved: 0 };
    expect(hits(orphan(['b'], 'uncertain'))).toEqual({ ...missed, firstHits: 1, topThreeHits: 1, sentToClaude: 1 });
    expect(hits(orphan(['b'], 'generated'))).toEqual(missed);
    expect(hits(orphan(['b'], 'approved'))).toEqual({ ...missed, wrongApproved: 1 });
    // Mesmo com todos os outros limites no máximo
    const best = { firstHits: 75, topThreeHits: 75, sentToClaude: 75, belowThreshold: 19 };
    expect(failures({ ...best, wrongApproved: 1 })).toBe(1);
  });

  it('pergunta que piorou: perdeu o item certo, o "sem certeza" ou ganhou resposta pronta errada', () => {
    const right = measured('a', ['a'], 'approved', true);
    expect(gotWorse(right, orphan(['b'], 'uncertain'))).toBe(false);
    expect(gotWorse(right, orphan(['b'], 'generated'))).toBe(true);
    expect(gotWorse(right, orphan(['b'], 'approved'))).toBe(true);
    expect(gotWorse(right, measured('a', ['a'], 'generated', true))).toBe(false);
    expect(gotWorse(right, measured('a', ['b', 'a'], 'generated', true))).toBe(true);
    expect(gotWorse(right, measured('a', ['a'], 'uncertain', false))).toBe(true);
    expect(gotWorse(measured(null, ['b'], 'uncertain'), measured(null, ['b'], 'generated'))).toBe(true);
    expect(gotWorse(measured(null, ['b'], 'generated'), measured(null, ['b'], 'approved'))).toBe(true);
    expect(gotWorse(measured(null, ['b'], 'generated'), measured(null, ['b'], 'uncertain'))).toBe(false);
  });

  it('a conta dos limites separa as perguntas com e sem resposta na base', () => {
    const metrics = toSearchMetrics([
      measured('a', ['a', 'b'], 'approved', true),
      measured('a', ['b', 'a'], 'generated', true),
      measured('a', ['b'], 'approved'),
      measured(null, ['b'], 'uncertain'),
      measured(null, ['b'], 'approved'),
      measured(null, [], 'uncertain'),
    ]);
    expect(metrics).toEqual({
      withAnswer: 3,
      withoutAnswer: 3,
      firstHits: 1,
      topThreeHits: 2,
      sentToClaude: 2,
      belowThreshold: 2,
      wrongApproved: 2,
    });
  });

  it('a linha de base e um resultado melhor passam', () => {
    expect(failures({})).toBe(0);
    expect(failures({ firstHits: 75, topThreeHits: 75, sentToClaude: 75, belowThreshold: 19 })).toBe(0);
  });

  it.each<Partial<SearchMetrics>>([
    { firstHits: 70 },
    { topThreeHits: 73 },
    { sentToClaude: 72 },
    { belowThreshold: 8 },
    { wrongApproved: 1 },
  ])('um a menos reprova: %o', (change) => {
    expect(failures(change)).toBe(1);
  });

  it('mudar o conjunto de perguntas reprova até os limites serem revistos', () => {
    expect(failures({ withAnswer: 76 })).toBe(3);
    expect(failures({ withoutAnswer: 20 })).toBe(1);
  });
});

describe('texto do dia de admissão', () => {
  const approvedAnswer = knowledgeItems.find(({ id }) => id === 'va-admissao-valor')!.respostaAprovada;
  const noCall = { llm: { modo: 'claude' as const, chamadas: [] }, llmUsada: false };

  it('os dias 10, 14 e 15, a data 10/12 e as continuações exigem o texto fixo', () => {
    expect(EARLY_ADMISSION_CASES.map(({ id }) => id)).toEqual(['D10', 'D14', 'D15', 'A01', 'A02', 'A03']);
    expect(checkEarlyAdmission({ respostas: [messages.earlyAdmission], ...noCall })).toEqual([]);
  });

  it.each([
    'Bruno, como você entrou no dia 10, recebe o proporcional junto com o valor integral do mês seguinte.',
    'Bruno, no mês da admissão o valor é proporcional aos dias trabalhados.',
    'Bruno, ainda não tenho essa informação.',
    `Bruno, ${messages.earlyAdmission}`,
  ])('até o dia 15, qualquer outro texto reprova: %s', (reply) => {
    expect(checkEarlyAdmission({ respostas: [reply], ...noCall })).toHaveLength(1);
  });

  it('até o dia 15, uma chamada ao Claude reprova, mesmo com o texto certo', () => {
    const respostas = [messages.earlyAdmission];
    const rewrite = { tipo: 'reescrita' as const, custoUsd: 0.0001 };
    expect(checkEarlyAdmission({ respostas, llm: { modo: 'claude', chamadas: [rewrite] }, llmUsada: false })).toHaveLength(1);
    expect(checkEarlyAdmission({ respostas, ...noCall, llmUsada: true })).toHaveLength(1);
  });

  it('pergunta que não é admissão não pode receber o texto fixo', () => {
    expect(NOT_ADMISSION_CASES.map(({ question }) => question)).toEqual(['O vale cai no dia 10?']);
    expect(checkNotAdmission({ respostas: ['O crédito é feito todo dia 20.'] })).toEqual([]);
    expect(checkNotAdmission({ respostas: [`Bruno, ${messages.earlyAdmission}`] })).toHaveLength(1);
  });

  it('os dias 16 e 20 exigem a resposta aprovada do item, como está na base', () => {
    expect(LATE_ADMISSION_CASES.map(({ question }) => question)).toEqual([
      'Entrei no dia 16. Quando vou receber o valor cheio?',
      'Entrei no dia 20. Quando vou receber o valor cheio?',
    ]);
    expect(checkLateAdmission({ respostas: [approvedAnswer], ...noCall })).toEqual([]);
  });

  it.each([
    // A resposta que o Claude deu no servidor
    'Bruno, o proporcional sai no mês da admissão, e o valor integral, no mês seguinte.',
    'Como você entrou depois da compra, recebe o proporcional junto com o valor integral do mês seguinte.',
    `Bruno, ${approvedAnswer}`,
    messages.earlyAdmission,
  ])('do dia 16 em diante, qualquer outro texto reprova: %s', (reply) => {
    expect(checkLateAdmission({ respostas: [reply], ...noCall })).toHaveLength(1);
  });

  it('do dia 16 em diante, uma chamada ao Claude reprova, mesmo com o texto certo', () => {
    const respostas = [approvedAnswer];
    const answer = { tipo: 'resposta' as const, custoUsd: 0.0001 };
    expect(checkLateAdmission({ respostas, llm: { modo: 'claude', chamadas: [answer] }, llmUsada: false })).toHaveLength(1);
    expect(checkLateAdmission({ respostas, ...noCall, llmUsada: true })).toHaveLength(1);
  });
});

describe('assunto novo e falhas conhecidas', () => {
  it('o certo é a camada 8, sem item e sem juntar a pergunta anterior', () => {
    expect(checkUnrelatedQuestion({ camada: 8 })).toEqual([]);
    expect(checkUnrelatedQuestion({ camada: 8, perguntaReescrita: 'qual o valor do vale? tem auxílio creche?' })).toHaveLength(1);
    const item = { id: 'va-valor', tema: 'Vale', perguntaPrincipal: 'Qual é o valor?' };
    expect(checkUnrelatedQuestion({ camada: 7, itensUsados: [item] })).toEqual(['respondeu na camada 7', 'usou va-valor']);
  });

  it('nenhum caso é falha conhecida: todos reprovam', () => {
    const cases = [...UNRELATED_QUESTION_CASES, ...EARLY_ADMISSION_CASES, ...NOT_ADMISSION_CASES, ...LATE_ADMISSION_CASES];
    expect(cases.map(({ id }) => id)).toEqual(['C01', 'C02', 'D10', 'D14', 'D15', 'A01', 'A02', 'A03', 'N01', 'D16', 'D20']);
    expect(cases.filter(({ knownFailure }) => knownFailure)).toEqual([]);
  });

  const ok = { layer: 7, reply: 'certa', problems: [] };
  const wrong = { layer: 7, reply: 'resposta errada', problems: ['regra trocada'] };
  const base = { id: 'X1', employeeId: 'bruno', question: 'pergunta' };
  const known = { ...base, knownFailure: 'motivo' };

  it('falha conhecida aparece no relatório e não reprova', () => {
    const report = reportCase(known, [ok, wrong]);
    expect(report.status).toBe('known-failure');
    expect(isBlocking(report)).toBe(false);
    const text = formatCases([report]).join('\n');
    expect(text).toContain('| 1/2 |');
    expect(text).toContain('falha conhecida: motivo');
    expect(text).toContain('resposta errada');
  });

  it('falha conhecida que passa a acertar gera aviso, sem reprovar', () => {
    const report = reportCase(known, [ok, ok]);
    expect(report.status).toBe('fixed');
    expect(isBlocking(report)).toBe(false);
    expect(formatCases([report]).join('\n')).toContain('**Aviso:** X1');
  });

  it('nos outros casos, uma repetição errada reprova; sem nenhuma medida, também', () => {
    expect(reportCase(base, [ok]).status).toBe('passed');
    expect(isBlocking(reportCase(base, [ok, wrong]))).toBe(true);
    expect(isBlocking(reportCase(known, []))).toBe(true);
  });
});

describe('avaliação com o Claude', () => {
  const prices = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 };

  it('sem --confirm, não está autorizada', () => {
    expect(parseClaudeRunOptions([])).toEqual({ confirmed: false, maxCostUsd: 0.1, savePath: undefined });
    expect(parseClaudeRunOptions(['--confirm', '--max-cost-usd', '0.05', '--salvar', 'a.md'])).toEqual({
      confirmed: true,
      maxCostUsd: 0.05,
      savePath: 'a.md',
    });
  });

  it.each([
    [['--max-cost-usd', '0']],
    [['--max-cost-usd', '0,10']],
    // Saiu junto com os casos que repetiam a mesma pergunta ao Claude
    [['--repetitions', '1']],
    [['--sim']],
    [['confirm']],
  ])('opção inválida é erro: %j', (args) => {
    expect(() => parseClaudeRunOptions(args)).toThrow();
  });

  it('conta as chamadas no pior caso e estima o custo pelos preços', () => {
    expect(maxCallsFor({ hasPrevious: false })).toBe(1);
    expect(maxCallsFor({ hasPrevious: true })).toBe(3);
    expect(typicalCallUsd(prices)).toBeCloseTo(0.000295, 9);
    expect(maxCallUsd(prices, 800)).toBeCloseTo(0.0009625, 9);
  });

  it('não começa uma conversa que pode passar do custo máximo', () => {
    const guard = new CostGuard(0.01, 0.001);
    expect(guard.canStart(3)).toBe(true);
    guard.add(0.0075);
    expect(guard.canStart(3)).toBe(false);
    expect(guard.canStart(1)).toBe(true);
    // Chamada que falhou conta pelo máximo
    guard.add(0, true);
    expect(guard.totalUsd).toBeCloseTo(0.0085, 9);
  });

  it('nenhum comando de teste roda uma avaliação', () => {
    const { scripts } = JSON.parse(readFile('package.json')) as { scripts: Record<string, string> };
    const testScripts = Object.entries(scripts).filter(([name]) => /^(pre|post)?test(:|$)/.test(name));
    expect(testScripts.length).toBeGreaterThan(0);
    for (const [, command] of testScripts) expect(command).not.toMatch(/eval-|avaliar|claude/);
  });
});

describe('isolamento das avaliações', () => {
  it('tira o banco e usa a busca híbrida, mas respeita o RETRIEVER do terminal', () => {
    const target: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://exemplo',
      KNOWLEDGE_SOURCE: 'database',
      RM_SOURCE: 'sqlserver',
    };
    isolateEnvironment(target, { ANTHROPIC_API_KEY: '' });
    expect(target).toMatchObject({
      DATABASE_URL: '',
      KNOWLEDGE_SOURCE: 'file',
      ANTHROPIC_API_KEY: '',
      RETENTION_MODE: 'off',
      RM_SOURCE: 'none',
      RETRIEVER: 'hibrido',
    });

    const compared: NodeJS.ProcessEnv = { RETRIEVER: 'tfidf' };
    isolateEnvironment(compared);
    expect(compared.RETRIEVER).toBe('tfidf');
  });

  it('com o banco configurado, a avaliação não começa', () => {
    expect(() => assertNoDatabase({ DATABASE_URL: 'postgresql://exemplo' })).toThrow('DATABASE_URL');
    expect(() => assertNoDatabase({})).not.toThrow();
  });

  it.each([
    'src/scripts/eval-search.ts',
    'src/scripts/eval-e2e.ts',
    'src/scripts/save-search-reference.ts',
  ])('%s se isola antes de carregar o env.ts', (path) => {
    const source = readFile(path);
    const isolated = source.indexOf('isolateEnvironment(process.env');
    expect(isolated).toBeGreaterThan(-1);
    expect(source.indexOf("await import('../env.js')")).toBeGreaterThan(isolated);
    expect(source.indexOf('assertNoDatabase(env)')).toBeGreaterThan(isolated);
    // Import estático roda antes do isolamento: só tipos e os módulos que não leem o ambiente
    const staticImports = [...source.matchAll(/^import (?!type ).*from '(\.[^']+)';/gm)].map(([, module]) => module);
    expect(staticImports).toContain('../evaluation/isolation.js');
    for (const module of staticImports) expect(module).toMatch(/^\.\.\/evaluation\/(isolation|claude-run)\.js$/);
  });
});
