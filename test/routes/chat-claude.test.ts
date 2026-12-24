import type { BaseMessage } from '@langchain/core/messages';
import { beforeEach, describe, expect, it } from 'vitest';
import { findEmployee } from '../../src/data/loader.js';
import type { RegisteredEmployee } from '../../src/domain/types.js';
import { ClaudeGenerator } from '../../src/pipeline/claude-generator.js';
import { DailyBudget } from '../../src/pipeline/budget.js';
import { memoryFor } from '../../src/rag/memory.js';
import { logFields } from '../../src/routes/chat.js';
import { criarAppDeTeste, ids } from '../helpers/app.js';
import { criarChatFalso, CUSTO_USO, CUSTO_USO_CURTO, PRECOS } from '../helpers/fake-chat.js';

// Casos cobertos (POST /api/chat com o ClaudeGenerator e o ChatAnthropic do LangChain substituído por um modelo falso, sem rede):
// - a camada 7 usa o modelo e devolve o modo "claude" com os tokens
// - o custo da resposta é calculado a partir do usage_metadata
// - itensUsados vazio → camada 8
// - erro do modelo → fallback roteirizado
// - orçamento esgotado → modo "orcamento-esgotado", sem chamar o modelo
// - pergunta sem item relevante não chama o modelo
// - pelo fluxo real da conversa, as mensagens de identificação não entram no histórico enviado à LLM nem na memória
// - com a conversa iniciada, a saudação do começo da resposta é retirada; o prompt manda aplicar as condições literalmente
// - o prompt traz as regras do teste manual (contas, lista de benefícios, palavras da base, desconto ambíguo)
// - a reescrita da pergunta só é chamada em continuações e aparece em perguntaReescrita
// - a busca usa a pergunta reescrita; reescrita que não acha nada na base é descartada
// - o custo soma a chamada de reescrita e a de resposta

const RESPOSTA_PADRAO = {
  resposta: 'Bruno, como você entrou no dia 20, o mês da admissão é proporcional.',
  tema: 'Vale Alimentação / Refeição',
  confianca: 0.9,
  itensUsados: ['va-admissao-valor'],
};

let saidaResposta: unknown = RESPOSTA_PADRAO;
let textoReescrita = 'Fui admitido no dia 20, quanto recebo de vale alimentação no primeiro mês?';
let falhar = false;

const chat = criarChatFalso({
  resposta: async () => {
    if (falhar) throw Object.assign(new Error('falha simulada'), { status: 500 });
    return saidaResposta;
  },
  texto: async () => textoReescrita,
});

const orcamento = new DailyBudget(1);

const teste = criarAppDeTeste({
  gerador: new ClaudeGenerator({
    createModel: chat.criarModelo,
    model: 'claude-haiku-5-5',
    maxTokens: 400,
    timeoutMs: 1000,
    callsPerMinute: 1000,
    prices: PRECOS,
    budget: orcamento,
    logger: { warn: () => {} },
  }),
});

// Dia 20: até o dia 15, a resposta é um texto fixo, sem o Claude (ver admission-rule.test.ts)
const CASO_ESPECIFICO = 'Entrei no dia 20. Quando vou receber o valor cheio?';
const CONTINUACAO = 'Como falei, eu entrei no dia 20. Neste caso, quanto eu receberia?';

const promptDa = (chamada: [BaseMessage[], unknown]) => JSON.stringify(chamada[0].map((mensagem) => mensagem.content));

beforeEach(() => {
  saidaResposta = RESPOSTA_PADRAO;
  textoReescrita = 'Fui admitido no dia 20, quanto recebo de vale alimentação no primeiro mês?';
  falhar = false;
  orcamento.reset();
  chat.resposta.mockClear();
  chat.texto.mockClear();
});

describe('POST /api/chat no modo claude (mock)', () => {
  it('a camada 7 usa o modelo', async () => {
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(chat.resposta).toHaveBeenCalledTimes(1);
    expect(saida.camada).toBe(7);
    expect(saida.respostas).toEqual([RESPOSTA_PADRAO.resposta]);
    expect(ids(saida)).toEqual(['va-admissao-valor']);
    expect(saida.llm).toMatchObject({ modo: 'claude', modelo: 'claude-haiku-5-5', tokensEntrada: 6500, tokensSaida: 250 });
  });

  it('o custo vem do usage_metadata', async () => {
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(saida.custo.llmUsd).toBeCloseTo(CUSTO_USO, 10);
    expect(orcamento.spentTodayUsd()).toBeCloseTo(CUSTO_USO, 10);
  });

  it('itensUsados vazio vai para a camada 8', async () => {
    saidaResposta = { ...RESPOSTA_PADRAO, itensUsados: [] };
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(chat.resposta).toHaveBeenCalledTimes(1);
    expect(saida.camada).toBe(8);
    expect(saida.llm.modo).toBe('claude');
  });

  it.each([
    ['confiança baixa', { ...RESPOSTA_PADRAO, confianca: 0.2 }],
    ['resposta sem base', { ...RESPOSTA_PADRAO, itensUsados: [] }],
  ])('%s: termina na camada 8, mas o log registra modoLlm "claude" e o custo entra no gasto do dia', async (_caso, saida) => {
    saidaResposta = saida;
    const resposta = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(resposta.camada).toBe(8);
    expect(resposta.llmUsada).toBe(true);
    expect(resposta.custo.llmUsd).toBeCloseTo(CUSTO_USO, 10);
    expect(orcamento.spentTodayUsd()).toBeCloseTo(CUSTO_USO, 10);
    expect(logFields('bruno', resposta, 10)).toMatchObject({
      camada: 8,
      modoLlm: 'claude',
      tokensEntrada: 6500,
      custoUsd: CUSTO_USO,
    });
  });

  it('lista de benefícios: um trecho por tema vai para o Claude, sem busca', async () => {
    saidaResposta = {
      resposta: 'Bruno, na base tenho informações sobre o vale alimentação e o plano CEN1. A lista completa é confirmada com o DP.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-operadora', 'ps-cen1'],
    };
    const saida = await teste.perguntar('bruno', 'Quais benefícios eu tenho?');
    expect(saida.camada).toBe(7);
    expect(ids(saida)).toEqual(['va-operadora', 'ps-cen1']);
    const prompt = promptDa(chat.resposta.mock.calls[0] as [BaseMessage[], unknown]);
    expect([...prompt.matchAll(/\[([a-z0-9-]+)\] Tema/g)].map((achado) => achado[1])).toEqual(['va-operadora', 'ps-cen1']);
    expect(prompt).toContain('A pessoa pediu a lista dos benefícios');
  });

  it('erro do modelo cai no fallback roteirizado', async () => {
    falhar = true;
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(saida.camada).toBe(7);
    expect(saida.llm).toEqual({ modo: 'fallback', chamadas: [] });
    expect(saida.custo.llmUsd).toBe(0);
    expect(ids(saida)).toContain('va-admissao-valor');
  });

  it('orçamento esgotado usa o roteirizado sem chamar o modelo', async () => {
    orcamento.add(5);
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(chat.resposta).not.toHaveBeenCalled();
    expect(saida.llm.modo).toBe('orcamento-esgotado');
  });

  it('as mensagens de identificação não entram no histórico enviado à LLM nem na memória', async () => {
    const { confirmacao } = findEmployee('bruno') as RegisteredEmployee;
    const { sessaoId } = await teste.enviar('bruno', 'qual o valor do vale?');
    await teste.enviar('bruno', '01/01/2000, 999', sessaoId);
    await teste.enviar('bruno', `${confirmacao.nascimento}, ${confirmacao.digitosCpf}`, sessaoId);
    await teste.enviar('bruno', 'bom dia', sessaoId);
    await teste.enviar('bruno', CASO_ESPECIFICO, sessaoId);

    expect(chat.resposta).toHaveBeenCalledTimes(1);
    const prompt = promptDa(chat.resposta.mock.calls[0]);
    for (const texto of [prompt, JSON.stringify(await memoryFor(sessaoId).turns())]) {
      expect(texto).not.toContain(confirmacao.nascimento);
      expect(texto).not.toContain(confirmacao.nascimento.replaceAll('/', ''));
      expect(texto).not.toMatch(new RegExp(`\\b${confirmacao.digitosCpf}\\b`));
      expect(texto).not.toContain('999');
      expect(texto).not.toContain('bom dia');
    }
    // A dúvida pendente entra na memória no lugar da mensagem de confirmação
    expect((await memoryFor(sessaoId).turns()).map((troca) => troca.question)).toEqual([
      'qual o valor do vale?',
      CASO_ESPECIFICO,
    ]);
    expect(prompt).toContain('Colaborador: qual o valor do vale?');
  });

  it('com a conversa iniciada, tira a saudação do começo da resposta do Claude', async () => {
    saidaResposta = { ...RESPOSTA_PADRAO, resposta: 'Oi, Bruno! No mês da admissão o vale é proporcional.' };
    const saida = await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(saida.respostas).toEqual(['No mês da admissão o vale é proporcional.']);
  });

  it('o prompt manda aplicar as condições da base literalmente', async () => {
    await teste.perguntar('bruno', CASO_ESPECIFICO);
    expect(JSON.stringify(chat.resposta.mock.calls[0][0][0].content)).toContain('Aplique as condições da base literalmente');
  });

  it('o prompt traz as regras do teste manual (contas, lista de benefícios, palavras da base, desconto ambíguo)', async () => {
    await teste.perguntar('bruno', CASO_ESPECIFICO);
    const sistema = JSON.stringify(chat.resposta.mock.calls[0][0][0].content);
    for (const regra of [
      'Não faça contas que combinem valores de naturezas diferentes',
      'Na base, tenho informações sobre',
      'Nunca afirme que são os únicos',
      'Não acrescente detalhes que não estão nos trechos',
      'Se a palavra \\"desconto\\" for ambígua',
    ]) {
      expect(sistema).toContain(regra);
    }
  });

  it('pergunta sem item relevante não chama o modelo', async () => {
    const saida = await teste.perguntar('bruno', 'como funciona o vale transporte intermunicipal?');
    expect(chat.resposta).not.toHaveBeenCalled();
    expect(saida.camada).toBe(8);
  });
});

describe('POST /api/chat: reescrita da pergunta (mock)', () => {
  it('só reescreve continuações e soma o custo da reescrita ao da resposta', async () => {
    const sessaoId = await teste.identificar('bruno');
    const primeira = await teste.enviar('bruno', CASO_ESPECIFICO, sessaoId);
    expect(chat.texto).not.toHaveBeenCalled();
    expect(primeira.perguntaReescrita).toBeUndefined();

    const continuacao = await teste.enviar('bruno', CONTINUACAO, sessaoId);
    expect(chat.texto).toHaveBeenCalledTimes(1);
    expect(promptDa(chat.texto.mock.calls[0])).toContain(CASO_ESPECIFICO);
    expect(continuacao.perguntaReescrita).toBe(textoReescrita);
    expect(continuacao.camada).toBe(7);
    expect(continuacao.custo.llmUsd).toBeCloseTo(CUSTO_USO + CUSTO_USO_CURTO, 10);
    // A resposta recebe a pergunta reescrita junto com a original
    expect(promptDa(chat.resposta.mock.calls[1])).toContain(textoReescrita);
  });

  it('sem continuação nem histórico, não chama a reescrita', async () => {
    await teste.perguntar('bruno', 'qual o valor do vale?');
    await teste.perguntar('carla', 'e quanto custa isso?');
    expect(chat.texto).not.toHaveBeenCalled();
  });

  it('reescrita que não acha nada na base não substitui a busca', async () => {
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', CASO_ESPECIFICO, sessaoId);
    textoReescrita = 'xpto qwerty zzz';
    const saida = await teste.enviar('bruno', CONTINUACAO, sessaoId);
    expect(chat.texto).toHaveBeenCalledTimes(1);
    expect(saida.perguntaReescrita).not.toBe(textoReescrita);
    expect(ids(saida)).toContain('va-admissao-valor');
    // A chamada de reescrita foi feita e entra no custo, mesmo descartada
    expect(saida.custo.llmUsd).toBeCloseTo(CUSTO_USO + CUSTO_USO_CURTO, 10);
  });

  it('a busca usa a pergunta reescrita', async () => {
    const sessaoId = await teste.identificar('ana');
    await teste.enviar('ana', 'perdi meu cartão do vale', sessaoId);
    textoReescrita = 'Quanto custa a segunda via do cartão do vale alimentação?';
    saidaResposta = { ...RESPOSTA_PADRAO, itensUsados: ['va-segunda-via'] };

    // Sozinha, "e quanto custa isso?" traz um plano de saúde em 1º lugar (ver docs/avaliacao/busca-tfidf.md, P37)
    const saida = await teste.enviar('ana', 'e quanto custa isso?', sessaoId);
    expect(saida.perguntaReescrita).toBe(textoReescrita);
    const prompt = promptDa(chat.resposta.mock.calls.at(-1) as [BaseMessage[], unknown]);
    const primeiroTrecho = prompt.match(/\[([a-z0-9-]+)\] Tema/)?.[1];
    expect(primeiroTrecho).toBe('va-segunda-via');
    expect(ids(saida)).toEqual(['va-segunda-via']);
  });
});
