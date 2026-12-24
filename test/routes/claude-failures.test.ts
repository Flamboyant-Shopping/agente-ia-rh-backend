import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyBudget } from '../../src/pipeline/budget.js';
import { ClaudeGenerator } from '../../src/pipeline/claude-generator.js';
import { llmMonitor } from '../../src/pipeline/generator.js';
import { classifyLlmFailure, FAILURE_LOG_INTERVAL_MS, LlmMonitor } from '../../src/pipeline/llm-monitor.js';
import { criarAppDeTeste } from '../helpers/app.js';
import { criarChatFalso, PRECOS } from '../helpers/fake-chat.js';

// Falhas do Claude: log de erro com tipo e status, sem dados do pedido, aviso da volta e campo do /api/health.
// O colaborador recebe a resposta roteirizada, como antes.

// Quem diz o dia em que entrou recebe uma resposta já escrita, sem o Claude: aqui a pergunta precisa chegar a ele
const PERGUNTA = 'Se eu trabalhar só 15 dias, recebo o vale inteiro?';
const CHAVE = 'sk-ant-falsa-123';
const RESPOSTA = {
  resposta: 'No mês da admissão, o vale é proporcional.',
  tema: 'Vale Alimentação / Refeição',
  confianca: 0.9,
  itensUsados: ['va-admissao-valor'],
};

/** Erro no formato do SDK, com o que nunca pode ir para o log */
const erroDaApi = (status: number, message = 'falha') =>
  Object.assign(new Error(`${status} ${message} ${CHAVE} ${PERGUNTA}`), {
    status,
    headers: { 'x-api-key': CHAVE },
    error: { message: PERGUNTA },
  });

let responder: (signal?: AbortSignal) => Promise<unknown>;
const chat = criarChatFalso({ resposta: (_mensagens, { signal }) => responder(signal) });

const teste = criarAppDeTeste({
  gerador: new ClaudeGenerator({
    createModel: chat.criarModelo,
    model: 'claude-haiku-5-5',
    maxTokens: 400,
    timeoutMs: 20,
    callsPerMinute: 1000,
    prices: PRECOS,
    budget: new DailyBudget(1),
    logger: { warn: () => {} },
    monitor: llmMonitor,
  }),
});

const logger = { error: vi.fn(), info: vi.fn() };
const ultimaFalhou = async () =>
  (await teste.requisitar({ method: 'GET', url: '/api/health' })).json().lastLlmCallFailed as boolean;

beforeEach(() => {
  vi.clearAllMocks();
  llmMonitor.reset();
  llmMonitor.setLogger(logger);
  responder = async () => RESPOSTA;
});

describe('chamada que falha', () => {
  it('chave recusada: um log de erro com o tipo e o status, sem a chave nem a pergunta', async () => {
    responder = async () => {
      throw erroDaApi(401);
    };
    const saida = await teste.perguntar('bruno', PERGUNTA);
    expect(saida).toMatchObject({ camada: 7, llm: { modo: 'fallback' } });
    expect(saida.respostas).toHaveLength(1);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      { kind: 'invalid_api_key', httpStatus: 401, call: 'answer', model: 'claude-haiku-5-5', consecutiveFailures: 1 },
      expect.stringContaining('API key refused'),
    );
    const registrado = JSON.stringify(logger.error.mock.calls);
    expect(registrado).not.toContain(CHAVE);
    expect(registrado).not.toContain('trabalhar só 15 dias');
    expect(await ultimaFalhou()).toBe(true);
  });

  it('tempo esgotado: o tipo é timeout, sem status', async () => {
    responder = (signal) =>
      new Promise((_resolver, rejeitar) => {
        signal?.addEventListener('abort', () => rejeitar(new Error('abortado')));
      });
    expect((await teste.perguntar('bruno', PERGUNTA)).llm.modo).toBe('fallback');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'timeout', httpStatus: null }),
      expect.stringContaining('timed out'),
    );
  });

  it('quando o Claude volta, avisa uma vez e o /api/health deixa de indicar a falha', async () => {
    expect(await ultimaFalhou()).toBe(false);
    responder = async () => {
      throw erroDaApi(401);
    };
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', PERGUNTA, sessaoId);
    expect(await ultimaFalhou()).toBe(true);

    responder = async () => RESPOSTA;
    expect((await teste.enviar('bruno', PERGUNTA, sessaoId)).llm.modo).toBe('claude');
    await teste.enviar('bruno', PERGUNTA, sessaoId);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith({ failures: 1 }, expect.stringContaining('responding again'));
    expect(await ultimaFalhou()).toBe(false);
  });
});

describe('LlmMonitor', () => {
  it('repete o log no máximo uma vez por minuto e registra na hora uma falha depois da volta', () => {
    let agora = 1_000_000;
    const monitor = new LlmMonitor(logger, () => agora);
    const falhar = () => monitor.recordFailure('answer', 'modelo', erroDaApi(401), false);

    falhar();
    agora += FAILURE_LOG_INTERVAL_MS - 1;
    falhar();
    expect(logger.error).toHaveBeenCalledTimes(1);
    agora += 1;
    falhar();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error.mock.calls[1][0]).toMatchObject({ consecutiveFailures: 3 });

    monitor.recordSuccess();
    falhar();
    expect(logger.error).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['chave recusada', erroDaApi(401), 'invalid_api_key', 401],
    ['sem permissão', erroDaApi(403), 'invalid_api_key', 403],
    ['sem crédito', erroDaApi(400, 'Your credit balance is too low'), 'credit_or_rate_limit', 400],
    ['limite de gasto', erroDaApi(400, 'You have reached your specified API usage limits'), 'credit_or_rate_limit', 400],
    ['limite de chamadas', erroDaApi(429), 'credit_or_rate_limit', 429],
    ['modelo não encontrado', erroDaApi(404), 'model_not_found', 404],
    ['sem conexão', Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'connection', null],
    ['sem conexão, erro do SDK', new (class APIConnectionError extends Error {})(), 'connection', null],
    ['pedido inválido', erroDaApi(400), 'other', 400],
    ['API sobrecarregada', erroDaApi(529), 'other', 529],
    ['erro que não é Error', 'x', 'other', null],
  ])('%s', (_caso, erro, kind, httpStatus) => {
    expect(classifyLlmFailure(erro)).toEqual({ kind, httpStatus });
  });
});
