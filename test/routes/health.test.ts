import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerErrorHandlers } from '../../src/errors.js';
import { dailyBudget } from '../../src/pipeline/generator.js';
import { healthRoutes } from '../../src/routes/health.js';
import { criarAppDeTeste } from '../helpers/app.js';

// Casos cobertos:
// - 200 com status, servico, versao, llm, modelo, gastoHojeUsd e orcamentoDiarioUsd
// - sem chave da Anthropic, llm "roteirizado" e modelo null
// - não gera linhas no log, a não ser com erro; as outras rotas continuam no log

const teste = criarAppDeTeste();

describe('GET /api/health', () => {
  it('responde 200 com todos os campos', async () => {
    const resposta = await teste.requisitar({ method: 'GET', url: '/api/health' });
    expect(resposta.statusCode).toBe(200);
    const corpo = resposta.json();
    for (const campo of ['status', 'servico', 'versao', 'llm', 'modelo', 'gastoHojeUsd', 'orcamentoDiarioUsd']) {
      expect(corpo).toHaveProperty(campo);
    }
    expect(corpo).toMatchObject({ status: 'ok', servico: 'agente-ia-rh-backend', gastoHojeUsd: 0 });
    expect(typeof corpo.versao).toBe('string');
    expect(corpo.orcamentoDiarioUsd).toBeGreaterThan(0);
  });

  it('sem chave da Anthropic usa o modo roteirizado', async () => {
    const corpo = (await teste.requisitar({ method: 'GET', url: '/api/health' })).json();
    expect(corpo.llm).toBe('roteirizado');
    expect(corpo.modelo).toBeNull();
  });

  it('com a base do arquivo, mostra a origem, a quantidade e quando entrou em uso', async () => {
    const { knowledgeBase } = (await teste.requisitar({ method: 'GET', url: '/api/health' })).json();
    expect(knowledgeBase).toEqual({ source: 'file', items: 16, loadedAt: expect.any(String), lastReadFailed: false });
    expect(Number.isNaN(Date.parse(knowledgeBase.loadedAt))).toBe(false);
  });

  it('com o RM desligado, mostra a fonte none e nenhuma consulta', async () => {
    const { rm } = (await teste.requisitar({ method: 'GET', url: '/api/health' })).json();
    expect(rm).toEqual({ source: 'none', lastQueryOk: null });
  });
});

describe('log do /api/health', () => {
  afterEach(() => vi.restoreAllMocks());

  /** App só com esta rota e uma de comparação, com o log guardado em memória */
  async function appWithLog() {
    const lines: string[] = [];
    const app = Fastify({ logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } } });
    registerErrorHandlers(app);
    await app.register(healthRoutes, { prefix: '/api' });
    app.get('/outra', async () => ({ ok: true }));
    return { app, lines };
  }

  it('chamada com sucesso não gera linha; outra rota gera', async () => {
    const { app, lines } = await appWithLog();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect(lines).toEqual([]);
    await app.inject({ method: 'GET', url: '/outra' });
    expect(lines.length).toBeGreaterThan(0);
    await app.close();
  });

  it('com erro, a falha vai para o log', async () => {
    const { app, lines } = await appWithLog();
    vi.spyOn(dailyBudget, 'spentTodayUsd').mockImplementation(() => {
      throw new Error('falha de teste');
    });
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(500);
    expect(lines.join('')).toContain('falha de teste');
    await app.close();
  });
});
