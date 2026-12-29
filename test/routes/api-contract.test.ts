import type { InjectOptions } from 'fastify';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/env.js';
import { ClaudeGenerator } from '../../src/pipeline/claude-generator.js';
import { DailyBudget } from '../../src/pipeline/budget.js';
import { confirmacaoCerta, criarAppDeTeste } from '../helpers/app.js';
import { criarChatFalso, PRECOS } from '../helpers/fake-chat.js';
import { keyPaths } from '../helpers/key-paths.js';

// Rede de segurança da migração para inglês: o conjunto exato de chaves de cada resposta da API, como ela devolve hoje.
// Uma chave a mais, a menos ou com outro nome quebra o teste. Mudança de contrato atualiza este teste e o front no mesmo passo.
// As chaves foram levantadas lendo o código das rotas (src/routes) e dos tipos de resposta (ChatOutput em src/pipeline/pipeline.ts).
// Casos cobertos:
// - keyPaths: objeto aninhado, lista na raiz e lista vazia
// - GET /api/health, /api/perfis (cadastrado e não cadastrado, sem confirmacao), /api/temas (com e sem termos),
//   /api/base com e sem perfilId (sem observacao)
// - POST /api/chat: 1ª mensagem, número não cadastrado, confirmação (sem mensagemDeIdentificacao), confirmação com dúvida
//   pendente, camada 6, camada 7 com o Claude falso, continuação com perguntaReescrita, camada 8, transbordo,
//   atendente ativo, atendente acima do limite por minuto (limiteExcedido) e colaborador bloqueado
// - POST /api/chat/reiniciar, /api/chat/desbloquear, /api/chat/atendente (responder e encerrar), GET /api/alertas e /api/lacunas
// - erros: todos em { erro }

const RESPOSTA_CLAUDE = {
  resposta: 'Bruno, no mês da admissão o valor é proporcional.',
  tema: 'Vale Alimentação / Refeição',
  confianca: 0.9,
  itensUsados: ['va-admissao-valor'],
};
const PERGUNTA_REESCRITA = 'Se eu trabalhar só 15 dias, quanto recebo de vale alimentação no primeiro mês?';
// Sem o dia da admissão, que tem resposta já escrita, sem o Claude (ver admission-rule.test.ts)
const CASO_ESPECIFICO = 'Se eu trabalhar só 15 dias, recebo o vale inteiro?';
const CONTINUACAO = 'Como falei, vou trabalhar só 15 dias. Neste caso, quanto eu receberia?';
const ADMISSAO_DIA_20 = 'Entrei no dia 20. Quando vou receber o valor cheio?';
const ADMISSAO_ATE_DIA_15 = 'Entrei no dia 10. Quando vou receber o valor cheio?';
const CONFIRMACAO_ERRADA = '01/01/2000, 999';
// Sem item relevante na base: vai para a camada 8 sem chamar o Claude e vira lacuna (ver chat-claude.test.ts)
const SEM_INFORMACAO = 'como funciona o vale transporte intermunicipal?';

const fakeChat = criarChatFalso({ resposta: async () => RESPOSTA_CLAUDE, texto: async () => PERGUNTA_REESCRITA });

const teste = criarAppDeTeste({
  gerador: new ClaudeGenerator({
    createModel: fakeChat.criarModelo,
    model: 'claude-haiku-5-5',
    maxTokens: 400,
    timeoutMs: 1000,
    callsPerMinute: 1000,
    prices: PRECOS,
    budget: new DailyBudget(1),
    logger: { warn: () => {} },
  }),
});
const { requisitar, enviar, identificar, perguntar } = teste;

/** Compara os caminhos de chaves sem depender da ordem em que estão escritos aqui */
function expectKeys(value: unknown, expected: string[]) {
  expect(keyPaths(value)).toEqual([...expected].sort());
}

const getJson = async (url: string): Promise<unknown> => (await requisitar({ method: 'GET', url })).json();

async function postJson(url: string, payload: object): Promise<unknown> {
  const response = await requisitar({ method: 'POST', url, payload });
  expect(response.statusCode).toBe(200);
  return response.json();
}

/** Três confirmações erradas: o perfil fica bloqueado e gera o alerta de identificação */
async function lockEmployee(employeeId: string): Promise<string> {
  const { sessaoId } = await enviar(employeeId, 'oi');
  for (let attempt = 0; attempt < 3; attempt++) await enviar(employeeId, CONFIRMACAO_ERRADA, sessaoId);
  return sessaoId;
}

/** Sessão identificada e transferida para o atendente */
async function handOff(employeeId: string): Promise<string> {
  const sessaoId = await identificar(employeeId);
  const saida = await enviar(employeeId, 'quero falar com um atendente', sessaoId);
  expect(saida.estadoSessao).toBe('com-atendente');
  return sessaoId;
}

const HEALTH_KEYS = [
  'status',
  'servico',
  'versao',
  'llm',
  'modelo',
  'gastoHojeUsd',
  'orcamentoDiarioUsd',
  'lastLlmCallFailed',
  'retention',
  'retention.mode',
  'retention.lastCompletedAt',
  'retention.lastRunFailed',
  'retention.configInvalid',
  'knowledgeBase',
  'knowledgeBase.source',
  'knowledgeBase.items',
  'knowledgeBase.loadedAt',
  'knowledgeBase.lastReadFailed',
  'rm',
  'rm.source',
  'rm.lastQueryOk',
  'horario',
];

const REGISTERED_EMPLOYEE_KEYS = [
  'id',
  'nome',
  'primeiroNome',
  'telefone',
  'cadastrado',
  'cargo',
  'nivel',
  'contrato',
  'area',
  'unidade',
  'ficticio',
];
const UNREGISTERED_EMPLOYEE_KEYS = ['id', 'nome', 'telefone', 'cadastrado', 'ficticio'];

const TOPIC_KEYS = ['ordem', 'nome', 'situacao', 'termos'];
const TOPIC_WITHOUT_KEYWORDS_KEYS = ['ordem', 'nome', 'situacao'];

// Em publico, só aparecem os campos que algum item usa hoje (contratos e niveis; areas e unidades não)
const KNOWLEDGE_BASE_KEYS = [
  'itens',
  'itens[].id',
  'itens[].area',
  'itens[].tema',
  'itens[].perguntaPrincipal',
  'itens[].variacoes',
  'itens[].respostaAprovada',
  'itens[].publico',
  'itens[].publico.contratos',
  'itens[].publico.niveis',
  'itens[].sensivel',
  'itens[].responsavelRevisao',
  'itens[].revisadoEm',
  ...TOPIC_KEYS.map((key) => `temas[].${key}`),
  'temas',
];

// Chaves de toda resposta do POST /api/chat; llm.chamadas é sempre uma lista (vazia sem chamada ao Claude)
const CHAT_KEYS = [
  'sessaoId',
  'respostas',
  'camada',
  'trilha',
  'trilha[].camada',
  'trilha[].nome',
  'trilha[].resultado',
  'estadoSessao',
  'transbordo',
  'alerta',
  'custo',
  'custo.mensagensBot',
  'custo.llmUsd',
  'llm',
  'llm.modo',
  'llm.chamadas',
  'llmUsada',
];
const USED_ITEMS_KEYS = ['confianca', 'itensUsados', 'itensUsados[].id', 'itensUsados[].tema', 'itensUsados[].perguntaPrincipal'];
const CLAUDE_CALL_KEYS = [
  'llm.modelo',
  'llm.tokensEntrada',
  'llm.tokensSaida',
  'llm.tokensCacheLeitura',
  'llm.tokensCacheEscrita',
  'llm.chamadas[].tipo',
  'llm.chamadas[].custoUsd',
];

const HUMAN_AGENT_KEYS = ['sessaoId', 'estadoSessao', 'mensagem', 'mensagem.autor', 'mensagem.texto', 'mensagem.horario'];

describe('keyPaths', () => {
  it('lista as chaves de objetos aninhados e junta as dos elementos das listas', () => {
    expect(keyPaths({ a: 1, b: { c: [{ d: 1 }, { e: 2 }] } })).toEqual(['a', 'b', 'b.c', 'b.c[].d', 'b.c[].e']);
  });

  it('lista na raiz vira "[]", e chave com valor null aparece', () => {
    expect(keyPaths([{ x: 1 }, { y: null }])).toEqual(['[].x', '[].y']);
  });

  it('lista vazia e valores simples não têm chaves internas', () => {
    expect(keyPaths({ lista: [], s: 'texto', n: 0 })).toEqual(['lista', 'n', 's']);
  });
});

describe('contrato da API: rotas de leitura', () => {
  it('GET /api/health', async () => {
    // Sem ANTHROPIC_API_KEY nos testes, modelo é null: a chave aparece igual
    expectKeys(await getJson('/api/health'), HEALTH_KEYS);
  });

  it('GET /api/perfis: cadastrado e não cadastrado, sem confirmacao', async () => {
    const employees = (await getJson('/api/perfis')) as { cadastrado: boolean }[];
    expectKeys(
      employees,
      REGISTERED_EMPLOYEE_KEYS.map((key) => `[].${key}`),
    );
    expectKeys(
      employees.find((employee) => employee.cadastrado),
      REGISTERED_EMPLOYEE_KEYS,
    );
    expectKeys(
      employees.find((employee) => !employee.cadastrado),
      UNREGISTERED_EMPLOYEE_KEYS,
    );
  });

  it('GET /api/temas: com e sem termos', async () => {
    const topics = (await getJson('/api/temas')) as object[];
    expectKeys(
      topics,
      TOPIC_KEYS.map((key) => `[].${key}`),
    );
    expectKeys(
      topics.find((topic) => !('termos' in topic)),
      TOPIC_WITHOUT_KEYWORDS_KEYS,
    );
  });

  it.each(['/api/base', '/api/base?perfilId=bruno'])('GET %s, sem observacao', async (url) => {
    expectKeys(await getJson(url), KNOWLEDGE_BASE_KEYS);
  });
});

describe('contrato da API: POST /api/chat', () => {
  it('1ª mensagem (camada 2)', async () => {
    const saida = await enviar('bruno', 'oi');
    expect(saida.camada).toBe(2);
    expectKeys(saida, CHAT_KEYS);
  });

  it('número não cadastrado', async () => {
    expectKeys(await enviar('nao-cadastrado', 'oi'), CHAT_KEYS);
  });

  it('confirmação: mensagemDeIdentificacao não sai na resposta', async () => {
    const { sessaoId } = await enviar('bruno', 'oi');
    const saida = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(saida.estadoSessao).toBe('identificado');
    expectKeys(saida, CHAT_KEYS);
  });

  it('confirmação com dúvida pendente: a resposta da dúvida vem no mesmo balão', async () => {
    const { sessaoId } = await enviar('bruno', 'qual o valor do vale?');
    const saida = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    // conferir: a dúvida pendente reprocessada termina na camada 6 (os outros testes só conferem o item va-valor)
    expect(saida.camada).toBe(6);
    expectKeys(saida, [...CHAT_KEYS, ...USED_ITEMS_KEYS]);
  });

  it('resposta pronta (camada 6)', async () => {
    const saida = await perguntar('bruno', 'qual o valor do vale?');
    expect(saida.camada).toBe(6);
    expectKeys(saida, [...CHAT_KEYS, ...USED_ITEMS_KEYS]);
  });

  it('resposta gerada com o Claude falso (camada 7)', async () => {
    const saida = await perguntar('bruno', CASO_ESPECIFICO);
    expect(saida.camada).toBe(7);
    expectKeys(saida, [...CHAT_KEYS, ...USED_ITEMS_KEYS, ...CLAUDE_CALL_KEYS]);
  });

  it.each([
    ['até o dia 15', ADMISSAO_ATE_DIA_15],
    ['do dia 16 em diante', ADMISSAO_DIA_20],
  ])('admissão %s (camada 7, sem o Claude): as mesmas chaves da resposta pronta', async (_caso, pergunta) => {
    const saida = await perguntar('bruno', pergunta);
    expect(saida.camada).toBe(7);
    expect(saida.llm.chamadas).toEqual([]);
    expectKeys(saida, [...CHAT_KEYS, ...USED_ITEMS_KEYS]);
  });

  it('continuação com a pergunta reescrita', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', CASO_ESPECIFICO, sessaoId);
    const saida = await enviar('bruno', CONTINUACAO, sessaoId);
    expect(saida.camada).toBe(7);
    expect(saida.perguntaReescrita).toBe(PERGUNTA_REESCRITA);
    expectKeys(saida, [...CHAT_KEYS, ...USED_ITEMS_KEYS, ...CLAUDE_CALL_KEYS, 'perguntaReescrita']);
  });

  it('sem informação (camada 8): confianca sem itensUsados', async () => {
    const saida = await perguntar('bruno', SEM_INFORMACAO);
    expect(saida.camada).toBe(8);
    expect(saida.llmUsada).toBe(false);
    expectKeys(saida, [...CHAT_KEYS, 'confianca']);
  });

  it('pedido de atendente (transbordo) e mensagem com o atendente ativo', async () => {
    const sessaoId = await identificar('bruno');
    const transbordo = await enviar('bruno', 'quero falar com um atendente', sessaoId);
    expect(transbordo.transbordo).toBe(true);
    expectKeys(transbordo, CHAT_KEYS);

    const comAtendente = await enviar('bruno', 'oi', sessaoId);
    expect(comAtendente.camada).toBe(3);
    expectKeys(comAtendente, CHAT_KEYS);
  });

  it('atendente ativo acima do limite por minuto: limiteExcedido', async () => {
    // Com o atendente ativo, as mensagens não contam: o perfil passa do limite com mensagens de outras sessões
    const sessaoId = await handOff('bruno');
    for (let message = 0; message < env.LIMITE_POR_MINUTO - 2; message++) await enviar('bruno', 'oi');
    const saida = await enviar('bruno', 'ainda estou aqui', sessaoId);
    expect(saida.camada).toBe(3);
    expect(saida.limiteExcedido).toBe(true);
    expectKeys(saida, [...CHAT_KEYS, 'limiteExcedido']);
  });

  it('colaborador bloqueado: na 3ª confirmação errada e nas mensagens seguintes', async () => {
    const { sessaoId } = await enviar('carla', 'oi');
    await enviar('carla', CONFIRMACAO_ERRADA, sessaoId);
    await enviar('carla', CONFIRMACAO_ERRADA, sessaoId);
    const bloqueio = await enviar('carla', CONFIRMACAO_ERRADA, sessaoId);
    expect(bloqueio.estadoSessao).toBe('bloqueado');
    expectKeys(bloqueio, CHAT_KEYS);

    const depois = await enviar('carla', 'oi', sessaoId);
    expect(depois.estadoSessao).toBe('bloqueado');
    expectKeys(depois, CHAT_KEYS);
  });
});

describe('contrato da API: demais rotas', () => {
  it('POST /api/chat/reiniciar', async () => {
    const { sessaoId } = await enviar('bruno', 'oi');
    expectKeys(await postJson('/api/chat/reiniciar', { sessaoId }), ['apagada']);
  });

  it('POST /api/chat/desbloquear', async () => {
    await lockEmployee('carla');
    expectKeys(await postJson('/api/chat/desbloquear', { perfilId: 'carla' }), ['perfilId', 'estavaBloqueado']);
  });

  it('POST /api/chat/atendente: responder e encerrar', async () => {
    const sessaoId = await handOff('bruno');
    const reply = await postJson('/api/chat/atendente', { sessaoId, acao: 'responder', mensagem: 'Olá, Bruno!' });
    expectKeys(reply, HUMAN_AGENT_KEYS);
    expectKeys(await postJson('/api/chat/atendente', { sessaoId, acao: 'encerrar' }), HUMAN_AGENT_KEYS);
  });

  it('GET /api/alertas', async () => {
    await lockEmployee('carla');
    expectKeys(await getJson('/api/alertas'), ['[].perfilId', '[].tipo', '[].trecho', '[].horario']);
  });

  it('GET /api/lacunas', async () => {
    await perguntar('bruno', SEM_INFORMACAO);
    expectKeys(await getJson('/api/lacunas'), ['[].perfilId', '[].pergunta', '[].horario']);
  });
});

describe('contrato da API: erros em { erro }', () => {
  it.each<[string, InjectOptions, number]>([
    ['rota inexistente', { method: 'GET', url: '/api/nao-existe' }, 404],
    ['corpo fora do formato', { method: 'POST', url: '/api/chat', payload: { mensagem: 'oi' } }, 400],
    [
      'JSON inválido',
      { method: 'POST', url: '/api/chat', headers: { 'content-type': 'application/json' }, payload: '{ perfilId: ' },
      400,
    ],
    ['corpo acima de 10 KB', { method: 'POST', url: '/api/chat', payload: { perfilId: 'bruno', mensagem: 'a'.repeat(11 * 1024) } }, 413],
    // conferir: status do corpo JSON vazio (FST_ERR_CTP_EMPTY_JSON_BODY)
    ['corpo JSON vazio', { method: 'POST', url: '/api/chat', headers: { 'content-type': 'application/json' }, payload: '' }, 400],
    // conferir: status do corpo que não é JSON (FST_ERR_CTP_INVALID_MEDIA_TYPE)
    ['corpo que não é JSON', { method: 'POST', url: '/api/chat', headers: { 'content-type': 'application/xml' }, payload: '<a/>' }, 415],
    ['perfil inexistente no chat', { method: 'POST', url: '/api/chat', payload: { perfilId: 'ninguem', mensagem: 'oi' } }, 404],
    ['perfil inexistente na base', { method: 'GET', url: '/api/base?perfilId=ninguem' }, 404],
    ['perfil inexistente no desbloqueio', { method: 'POST', url: '/api/chat/desbloquear', payload: { perfilId: 'ninguem' } }, 404],
    [
      'sessão inexistente no atendente',
      { method: 'POST', url: '/api/chat/atendente', payload: { sessaoId: 'nao-existe', acao: 'encerrar' } },
      404,
    ],
  ])('%s', async (_caso, options, status) => {
    const response = await requisitar(options);
    expect(response.statusCode).toBe(status);
    expectKeys(response.json(), ['erro']);
  });

  it('sessão fora do atendimento no POST /api/chat/atendente (409)', async () => {
    const sessaoId = await identificar('bruno');
    const response = await requisitar({ method: 'POST', url: '/api/chat/atendente', payload: { sessaoId, acao: 'encerrar' } });
    expect(response.statusCode).toBe(409);
    expectKeys(response.json(), ['erro']);
  });
});
