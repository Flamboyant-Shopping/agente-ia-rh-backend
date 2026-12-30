import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { clearEmployeeControl } from '../../src/pipeline/employee-control.js';
import { messages } from '../../src/pipeline/messages.js';
import type { ChatOutput } from '../../src/pipeline/pipeline.js';
import { clearRecords, listAlerts, listGaps } from '../../src/pipeline/records.js';
import { clearSessions, getSession, PRIVATE_QUESTIONS } from '../../src/pipeline/sessions.js';
import type { RmSourceKind } from '../../src/rm/rm-source.js';
import { MemoryStateStorage } from '../../src/storage/memory-storage.js';
import { confirmacaoCerta } from '../helpers/app.js';
import { montarGeradorFalso } from '../helpers/fake-chat.js';
import { MemoryConversationRepository } from '../helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from '../helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from '../helpers/memory-records.js';
import { MemoryRetentionRepository } from '../helpers/memory-retention.js';
import { observedRmSource } from '../helpers/rm-source.js';

// Benefícios da própria pessoa pelo POST /api/chat, com a fonte simulada, o banco em memória e o Claude falso.
// Os textos de cada situação estão em rm-benefit-reply.test.ts

const ALLOWANCE = 'quanto é o meu vale alimentação?';
const TRANSPORT = 'quanto desconta do meu vale transporte?';
const DENTAL = 'quanto eu pago no plano odontológico?';
const ATTENDANCE = 'quanto recebi de assiduidade?';
const INSURANCE = 'eu tenho seguro de vida?';
const QUESTIONS = [ALLOWANCE, TRANSPORT, DENTAL, ATTENDANCE, INSURANCE];
const VACATION = 'quantos dias de férias eu tenho?';
/** P08 da avaliação da busca */
const P08 = 'quanto eu ganho de vale refeição por mês?';
const VALE = 'qual o valor do vale?';
const UNANSWERED = 'como funciona a PLR?';
/** Vai sempre para o Claude (chat-follow-up.test.ts) */
const TO_CLAUDE = 'Entrei antes do dia 20, vou receber o vale cheio?';
const CLOSING = `\n\n${messages.benefits.closing}`;
const { stored: STORED } = messages.benefits;

/** Trechos que só existem na resposta com dados, os valores fictícios e a chapa. R$ 1.222,00 também está na base */
const PRIVATE_DATA = [
  /folha de novembro/,
  /folha recente/,
  /\(mercado\)|\(restaurante\)/,
  /Valor entregue|Desconto na folha|Seu plano:|Dependentes:|entregues|de desconto\n/,
  /262[.,]95|855[.,]4|366[.,]6|387[.,]2|173[.,]28|87[.,]65|175[.,]3|213[.,]45/,
  /(?<![\w-])00(10[1-4]|208)(?![\w-])/,
];
const expectNoPrivateData = (content: unknown) => {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  for (const pattern of PRIVATE_DATA) expect(text).not.toMatch(pattern);
};

const { gerador, resposta, texto } = montarGeradorFalso(
  {
    resposta: async () => ({
      resposta: 'Resposta do Claude.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-admissao-valor'],
    }),
    texto: async () => 'Quanto custa a segunda via do cartão do vale?',
  },
  { callsPerMinute: 1000 },
);
/** Tudo o que foi enviado ao Claude: respostas, reescritas e resumos */
const sentToClaude = () =>
  JSON.stringify([...resposta.mock.calls, ...texto.mock.calls].map(([sent]) => sent.map(({ content }) => content)));

let app: FastifyInstance;
let isOpen = false;
let queries = 0;
let logs: unknown[][] = [];
let repository: MemoryConversationRepository;
let stateStorage: MemoryStateStorage;

async function start(kind: RmSourceKind = 'simulated') {
  const rmSource = observedRmSource(kind, () => {
    queries += 1;
  });
  app = await buildApp({
    logger: false,
    gerador,
    armazenamento: stateStorage,
    rmSource,
    database: {
      url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
      createClient: async () => ({
        $queryRaw: async () => {},
        $disconnect: async () => {},
        conversations: repository,
        records: new MemoryRecordsRepository(repository),
        retention: new MemoryRetentionRepository(new MemoryRecordsRepository(repository)),
        knowledge: new MemoryPublishedKnowledge(),
      }),
    },
  });
  isOpen = true;
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(app.log, level).mockImplementation((...args: unknown[]) => {
      // As linhas HTTP do Fastify levam os objetos da requisição, que o log real reduz a método, rota e situação
      const [fields] = args;
      const isHttp = typeof fields === 'object' && fields !== null && ('req' in fields || 'res' in fields);
      if (!isHttp) logs.push(args);
    });
  }
}

/** Fecha o app e, com isso, espera as gravações */
async function close() {
  if (isOpen) await app.close();
  isOpen = false;
}

async function restart(kind?: RmSourceKind) {
  await close();
  clearSessions();
  clearEmployeeControl();
  await start(kind);
}

async function send(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
  const response = await app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId, mensagem, sessaoId } });
  expect(response.statusCode).toBe(200);
  return response.json() as ChatOutput;
}

async function identify(perfilId: string): Promise<string> {
  const { sessaoId } = await send(perfilId, 'oi');
  expect((await send(perfilId, confirmacaoCerta(perfilId), sessaoId)).estadoSessao).toBe('identificado');
  return sessaoId;
}

/** Depois de reiniciar, a identificação pelo RM se perde: a pessoa confirma de novo, na mesma conversa */
async function identifyAgain(perfilId: string, sessaoId: string) {
  expect((await send(perfilId, 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
  const output = await send(perfilId, confirmacaoCerta(perfilId), sessaoId);
  expect(output).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
}

beforeEach(async () => {
  clearSessions();
  clearEmployeeControl();
  clearRecords();
  resposta.mockClear();
  texto.mockClear();
  queries = 0;
  logs = [];
  repository = new MemoryConversationRepository();
  stateStorage = new MemoryStateStorage();
  await start();
});

afterEach(close);

describe('resposta com os dados do RM', () => {
  it('na camada 4, num balão só, só com o assunto perguntado, sem Claude, dúvida nem alerta', async () => {
    const output = await send('ana', ALLOWANCE, await identify('ana'));
    expect(output).toMatchObject({
      camada: 4,
      respostas: [
        `Ana, este é o seu vale alimentação na folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 1.222,00${CLOSING}`,
      ],
      transbordo: false,
      alerta: false,
      llmUsada: false,
    });
    expect(output.custo).toEqual({ mensagensBot: 1, llmUsd: 0 });
    expect(queries).toBe(1);
    expect(sentToClaude()).toBe('[]');
    expect([listGaps(), listAlerts()]).toEqual([[], []]);
  });

  it('a pergunta sugerida na resposta é entendida, e a divisão responde direto', async () => {
    const sessaoId = await identify('bruno');
    const ask = async (question: string) => (await send('bruno', question, sessaoId)).respostas[0];
    expect(await ask(ALLOWANCE)).toContain('Para ver, pergunte: "quanto é o meu vale refeição?"');
    expect(await ask('quanto é o meu vale refeição?')).toContain('- Vale refeição (restaurante): R$ 366,60');
    expect(await ask('como está dividido o meu vale?')).toContain('- Total dos dois: R$ 1.222,00');
    expect(queries).toBe(3);
  });

  it('cada perfil recebe a situação dele, em cada assunto', async () => {
    const askAll = async (perfilId: string) => {
      const sessaoId = await identify(perfilId);
      const replies: string[] = [];
      for (const question of QUESTIONS) replies.push((await send(perfilId, question, sessaoId)).respostas.join('|'));
      return replies;
    };
    const [, transport, dental, attendance, insurance] = await askAll('ana');
    expect(transport).toBe(`Ana, não encontrei vale transporte na sua folha de novembro de 2026.${CLOSING}`);
    expect(dental).toContain('- Seu plano: R$ 87,65');
    expect(attendance).toContain('você recebeu R$ 213,45 de assiduidade');
    expect(insurance).toBe(`Ana, o seguro de vida consta na sua folha de novembro de 2026.${CLOSING}`);
    const bruno = await askAll('bruno');
    expect(bruno[0]).toContain('- Vale alimentação (mercado): R$ 855,40');
    expect(bruno[1]).toContain('- Desconto na folha: R$ 173,28');
    expect(bruno[2]).toContain('- Dependentes: R$ 175,30');
    expect((await askAll('carla'))[0]).toBe(messages.benefits.notFound(['food'], 'Carla') + CLOSING);
    expect((await askAll('diego'))[3]).toBe(messages.benefits.unavailable(['attendance']));
  });

  it('a dúvida escrita antes da identificação só consulta depois dela, sem repetir o nome', async () => {
    const { sessaoId } = await send('ana', INSURANCE);
    expect(queries).toBe(0);
    const output = await send('ana', confirmacaoCerta('ana'), sessaoId);
    expect(output.respostas).toEqual([
      `Obrigado, Ana! Dados confirmados.\n\nO seguro de vida consta na sua folha de novembro de 2026.${CLOSING}`,
    ]);
    await close();
    expect(repository.messagesOf(sessaoId).at(-1)?.text).toBe(`Obrigado, [NOME]! Dados confirmados. ${STORED}`);
  });
});

describe('quando a pessoa não diz qual vale', () => {
  const MY_VALE = 'quanto é o meu vale?';
  const WHICH = (name: string) => messages.benefits.whichAllowance(name);
  const FOOD = '- Vale alimentação (mercado): R$ 855,40';
  const MEAL = '- Vale refeição (restaurante): R$ 366,60';
  const TRANSPORT_AMOUNT = '- Valor entregue: R$ 387,20';

  /** Identifica, escreve só "vale" e recebe a pergunta */
  async function askWhich(perfilId: string, name: string): Promise<string> {
    const sessaoId = await identify(perfilId);
    expect((await send(perfilId, MY_VALE, sessaoId)).respostas).toEqual([WHICH(name)]);
    return sessaoId;
  }

  it.each([
    'Qual é o valor do meu vale?',
    MY_VALE,
    'quanto eu recebo de vale por mês?',
    'Meu vale',
    'o meu vale',
    'quero ver o meu vale',
  ])(
    '"%s": pergunta qual, sem consultar o RM, sem Claude e sem dúvida registrada',
    async (question) => {
      const output = await send('ana', question, await identify('ana'));
      expect(output).toMatchObject({
        camada: 4,
        respostas: ['Ana, qual vale você quer consultar: alimentação, refeição ou transporte?'],
        transbordo: false,
        llmUsada: false,
      });
      expect(queries).toBe(0);
      expect(sentToClaude()).toBe('[]');
      expect([listGaps(), listAlerts()]).toEqual([[], []]);
    },
  );

  it.each([
    ['alimentação', [FOOD]],
    ['o de alimentacao, por favor', [FOOD]],
    ['mercado', [FOOD]],
    ['supermercado', [FOOD]],
    ['refeição', [MEAL]],
    ['o de refeição', [MEAL]],
    ['restaurante', [MEAL]],
    ['transporte', [TRANSPORT_AMOUNT]],
    ['vt', [TRANSPORT_AMOUNT]],
    ['ônibus', [TRANSPORT_AMOUNT]],
    ['alimentação e refeição', [FOOD, MEAL]],
    ['os dois', [FOOD, MEAL]],
    ['todos', [FOOD, MEAL, TRANSPORT_AMOUNT]],
    ['os três', [FOOD, MEAL, TRANSPORT_AMOUNT]],
  ])('"%s" logo depois da pergunta: só o que foi pedido, num balão só', async (answer, lines) => {
    const output = await send('bruno', answer, await askWhich('bruno', 'Bruno'));
    expect(output).toMatchObject({ camada: 4, llmUsada: false });
    expect(output.respostas).toHaveLength(1);
    for (const line of [FOOD, MEAL, TRANSPORT_AMOUNT]) expect(output.respostas[0].includes(line)).toBe(lines.includes(line));
    expect(queries).toBe(1);
  });

  it('fora de hora, a resposta curta segue o caminho de sempre', async () => {
    const unasked = await identify('bruno');
    expect((await send('bruno', 'transporte', unasked)).camada).not.toBe(4);
    const sessaoId = await askWhich('bruno', 'Bruno');
    await send('bruno', 'obrigado', sessaoId);
    expect((await send('bruno', 'transporte', sessaoId)).camada).not.toBe(4);
    expect(queries).toBe(0);
  });

  it('depois de respondida, a resposta curta não vale de novo', async () => {
    const sessaoId = await askWhich('bruno', 'Bruno');
    await send('bruno', 'alimentação', sessaoId);
    expect((await send('bruno', 'transporte', sessaoId)).camada).not.toBe(4);
    expect(queries).toBe(1);
  });

  it('outro assunto é atendido normalmente e encerra a espera', async () => {
    const sessaoId = await askWhich('bruno', 'Bruno');
    expect((await send('bruno', DENTAL, sessaoId)).respostas[0]).toContain('- Seu plano: R$ 87,65');
    await send('bruno', MY_VALE, sessaoId);
    expect((await send('bruno', VACATION, sessaoId)).respostas[0]).toContain('estas são as suas férias');
    await send('bruno', MY_VALE, sessaoId);
    expect((await send('bruno', VALE, sessaoId)).camada).not.toBe(4);
    expect((await send('bruno', 'transporte', sessaoId)).camada).not.toBe(4);
    expect(queries).toBe(2);
  });

  it('só "vale" ou "meu vale" repete a pergunta, e a espera continua', async () => {
    const sessaoId = await askWhich('bruno', 'Bruno');
    for (const answer of ['vale', 'meu vale']) {
      expect((await send('bruno', answer, sessaoId)).respostas).toEqual([WHICH('Bruno')]);
    }
    expect((await send('bruno', 'vt', sessaoId)).respostas[0]).toContain(TRANSPORT_AMOUNT);
  });

  it('continua valendo depois de reiniciar, e nada vai para o Claude', async () => {
    const sessaoId = await askWhich('bruno', 'Bruno');
    await restart();
    await identifyAgain('bruno', sessaoId);
    expect((await send('bruno', 'os dois', sessaoId)).respostas[0]).toContain('- Total dos dois: R$ 1.222,00');
    await restart();
    await identifyAgain('bruno', sessaoId);
    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalled();
    for (const secret of [MY_VALE, WHICH('Bruno'), STORED, ...Object.values(PRIVATE_QUESTIONS)]) {
      expect(sentToClaude()).not.toContain(secret);
    }
    expectNoPrivateData(sentToClaude());
  });

  it('escrita antes da identificação: a pergunta vem com a confirmação, sem repetir o nome', async () => {
    const { sessaoId } = await send('bruno', MY_VALE);
    expect((await send('bruno', confirmacaoCerta('bruno'), sessaoId)).respostas).toEqual([
      'Obrigado, Bruno! Dados confirmados. Qual vale você quer consultar: alimentação, refeição ou transporte?',
    ]);
    expect((await send('bruno', 'refeição', sessaoId)).respostas[0]).toContain(MEAL);
  });

  it('a pergunta não soma nem zera a contagem que leva ao atendente', async () => {
    const sessaoId = await identify('ana');
    await send('ana', UNANSWERED, sessaoId);
    for (const message of [MY_VALE, 'vale', 'meu vale']) {
      expect((await send('ana', message, sessaoId)).transbordo).toBe(false);
      expect(getSession(sessaoId)?.consecutiveUncertain).toBe(1);
    }
    expect((await send('ana', UNANSWERED, sessaoId)).transbordo).toBe(true);
  });

  it.each(['none', 'sqlserver'] as const)('com %s, não pergunta nem aceita a resposta curta', async (kind) => {
    // A fonte mudou depois da pergunta: a conversa era de um celular do RM e não é retomada
    const previous = await askWhich('ana', 'Ana');
    await restart(kind);
    expect((await send('ana', 'transporte', previous)).sessaoId).not.toBe(previous);
    const sessaoId = await identify('ana');
    expect((await send('ana', 'transporte', sessaoId)).camada).not.toBe(4);
    const output = await send('ana', MY_VALE, sessaoId);
    expect(output.camada).not.toBe(4);
    expect(output.respostas).not.toContain(WHICH('Ana'));
    expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(MY_VALE);
    expect(queries).toBe(0);
  });
});

describe('lista de vales e de benefícios', () => {
  const ALL = 'quais são os meus benefícios?';

  it.each(['Qual vale eu tenho?', 'quais vales eu recebo?'])('"%s" mostra os três, como "os três"', async (question) => {
    const [reply] = (await send('bruno', question, await identify('bruno'))).respostas;
    for (const line of ['R$ 855,40', 'R$ 366,60', '- Total dos dois', '- Valor entregue: R$ 387,20']) expect(reply).toContain(line);
    expect(queries).toBe(1);
  });

  it.each([
    ALL,
    'Quais benefícios eu tenho?',
    'qual é o valor dos meus benefícios?',
    'qual e o valor total dos meus beneficios?',
  ])('"%s" mostra tudo o que aparece na folha, na camada 4', async (question) => {
    const output = await send('bruno', question, await identify('bruno'));
    expect(output).toMatchObject({ camada: 4, llmUsada: false });
    expect(output.respostas).toHaveLength(1);
    expect(output.respostas[0]).toContain('Bruno, estes benefícios aparecem na sua folha de novembro de 2026:');
    expect(output.respostas[0]).toContain('- Vale transporte: R$ 387,20 entregues e R$ 173,28 de desconto');
    expect(sentToClaude()).toBe('[]');
  });

  it('a resposta não é gravada nem vai para o Claude, mesmo depois de reiniciar', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', ALL, sessaoId);
    expect(getSession(sessaoId)?.history.at(-1)).toMatchObject({ question: PRIVATE_QUESTIONS.benefits, replies: [STORED] });
    await restart();
    expectNoPrivateData([[...repository.conversations.values()], repository.messages]);
    await identifyAgain('bruno', sessaoId);
    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalled();
    expect(sentToClaude()).not.toContain(ALL);
    expectNoPrivateData(sentToClaude());
  });

  it.each(['none', 'sqlserver'] as const)('com %s, a lista de hoje continua, sem consultar o RM', async (kind) => {
    await restart(kind);
    const output = await send('bruno', ALL, await identify('bruno'));
    expect(output.camada).not.toBe(4);
    // A lista da camada 7: um trecho por tema
    expect(sentToClaude()).toContain('A pessoa pediu a lista dos benefícios');
    for (const question of ['meu vale', 'quais vales eu recebo?']) {
      expect((await send('bruno', question, await identify('bruno'))).camada).not.toBe(4);
    }
    expect(queries).toBe(0);
  });
});

describe('quando não consulta', () => {
  it.each(['none', 'sqlserver'] as const)('com %s, nenhum assunto consulta nem usa a camada 4', async (kind) => {
    await restart(kind);
    for (const question of QUESTIONS) {
      const sessaoId = await identify('ana');
      expect((await send('ana', question, sessaoId)).camada).not.toBe(4);
      expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(question);
    }
    expect(queries).toBe(0);
  });

  // A avaliação da busca roda com o RM desligado: o resultado da P08 não muda
  it('P08 consulta com simulated e segue o caminho de hoje com none e sqlserver', async () => {
    const simulated = await send('ana', P08, await identify('ana'));
    expect(simulated).toMatchObject({ camada: 4, llmUsada: false });
    expect(simulated.respostas[0]).toContain('não encontrei vale refeição na sua folha de novembro de 2026, mas aparece vale');
    expect(queries).toBe(1);
    for (const kind of ['none', 'sqlserver'] as const) {
      await restart(kind);
      const output = await send('ana', P08, await identify('ana'));
      expect(output.camada).not.toBe(4);
      expect(output.respostas[0]).not.toContain('na folha de');
    }
    expect(queries).toBe(1);
  });

  it('perguntas gerais, de outra pessoa e sobre plano de saúde', async () => {
    for (const question of [VALE, 'tenho direito a plano odontológico?', 'quanto o João recebe de vale?', 'quanto eu pago no plano de saúde?']) {
      await send('ana', question, await identify('ana'));
    }
    expect(queries).toBe(0);
  });

  it('não identificado e em atendimento humano', async () => {
    await send('ana', ALLOWANCE);
    const sessaoId = await identify('ana');
    await send('ana', 'atendente', sessaoId);
    expect(await send('ana', ALLOWANCE, sessaoId)).toMatchObject({ camada: 3, respostas: [] });
    expect(queries).toBe(0);
  });
});

describe('contagem de perguntas seguidas sem resposta', () => {
  it.each([
    ['ana', ALLOWANCE, 'com dados, zera', false],
    ['ana', TRANSPORT, 'sem lançamento, não muda', true],
    ['carla', ALLOWANCE, 'nenhuma folha, não muda', true],
    ['diego', ALLOWANCE, 'indisponível, não muda', true],
  ])('%s, "%s": %s', async (perfilId, question, _name, handoff) => {
    const sessaoId = await identify(perfilId);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(false);
    expect((await send(perfilId, question, sessaoId)).transbordo).toBe(false);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(handoff);
  });
});

describe('privacidade', () => {
  it('o banco, as listas e o log não têm valores nem chapa, e o log também não tem a pergunta', async () => {
    for (const perfilId of ['ana', 'bruno', 'carla', 'diego']) {
      const sessaoId = await identify(perfilId);
      for (const question of QUESTIONS) await send(perfilId, question, sessaoId);
      expectNoPrivateData(getSession(sessaoId));
    }
    await close();
    expectNoPrivateData([[...repository.conversations.values()], repository.messages, repository.gaps, repository.alerts]);
    expect([listGaps(), listAlerts()]).toEqual([[], []]);
    // Confere antes que o log do teste recebeu as linhas do chat e as do RM
    const text = JSON.stringify(logs);
    expect(text).toContain('mensagem do chat');
    expect(text).toContain('[rm] query finished');
    expect(text).toContain('[rm] query failed');
    expectNoPrivateData(text);
    expect(text).not.toContain('R$');
    for (const question of QUESTIONS) expect(text).not.toContain(question);
  });

  it('grava o texto substituto; só o indisponível é gravado como saiu', async () => {
    const texts: (string | undefined)[] = [];
    for (const [perfilId, question] of [['ana', ALLOWANCE], ['ana', TRANSPORT], ['carla', ALLOWANCE], ['diego', ALLOWANCE]]) {
      const sessaoId = await identify(perfilId);
      await send(perfilId, question, sessaoId);
      expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(PRIVATE_QUESTIONS.benefits);
      texts.push(getSession(sessaoId)?.history.at(-1)?.replies[0]);
    }
    expect(texts).toEqual([STORED, STORED, STORED, messages.benefits.unavailable(['food'])]);
    await close();
    expect(repository.messages.map(({ text }) => text)).toContain(STORED);
  });

  // A tabela de mensagens é o registro da conversa e nunca é lida de volta. O que volta depois de um reinício é o estado
  it.each([
    ['férias', VACATION, PRIVATE_QUESTIONS.vacation],
    ['benefícios', ALLOWANCE, PRIVATE_QUESTIONS.benefits],
  ])('%s: a pergunta fica na tabela de mensagens, e o estado da conversa só tem a marca', async (_name, question, mark) => {
    const sessaoId = await identify('ana');
    await send('ana', question, sessaoId);
    await close();
    const fromEmployee = repository.messagesOf(sessaoId).filter(({ author }) => author === 'employee');
    expect(fromEmployee.at(-1)?.text).toBe(question);
    const conversation = JSON.stringify(repository.conversations.get(sessaoId));
    expect(conversation).toContain(mark);
    expect(conversation).not.toContain(question);
  });

  it.each([
    ['férias', VACATION, messages.vacation.stored, PRIVATE_QUESTIONS.vacation],
    ['benefícios', ALLOWANCE, STORED, PRIVATE_QUESTIONS.benefits],
  ])('%s: depois de reiniciar, a pergunta e a resposta não vão para o Claude', async (_name, question, stored, mark) => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    const [reply] = (await send('bruno', question, sessaoId)).respostas;
    await restart();
    await identifyAgain('bruno', sessaoId);

    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalled();
    await send('bruno', 'perdi meu cartão do vale', sessaoId);
    await send('bruno', 'e quanto custa isso?', sessaoId);
    const rewrites = texto.mock.calls.length;
    expect(rewrites).toBeGreaterThan(0);
    // Passa da janela da memória: as trocas mais antigas viram resumo
    for (let i = 0; i < 6; i++) await send('bruno', VALE, sessaoId);
    expect(texto.mock.calls.length).toBeGreaterThan(rewrites);

    // As linhas da resposta, uma a uma: no JSON, a quebra de linha é outro texto
    const replyLines = reply.split('\n').filter((line) => line !== '' && !line.includes('"'));
    expect(replyLines.length).toBeGreaterThan(1);
    for (const secret of [question, stored, mark, ...replyLines]) expect(sentToClaude()).not.toContain(secret);
    expectNoPrivateData(sentToClaude());
  });

  it('nas mensagens seguintes, a pergunta e a resposta não vão para o Claude: resposta, reescrita e resumo', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', ALLOWANCE, sessaoId);
    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalledTimes(1);
    await send('bruno', 'perdi meu cartão do vale', sessaoId);
    await send('bruno', 'e quanto custa isso?', sessaoId);
    expect(texto).toHaveBeenCalledTimes(1);
    await send('bruno', DENTAL, sessaoId);
    // Passa da janela da memória: as trocas mais antigas viram resumo
    for (let i = 0; i < 6; i++) await send('bruno', VALE, sessaoId);
    expect(texto.mock.calls.length).toBeGreaterThan(1);

    for (const secret of [ALLOWANCE, DENTAL, STORED, PRIVATE_QUESTIONS.benefits]) {
      expect(sentToClaude()).not.toContain(secret);
    }
    expectNoPrivateData(sentToClaude());
  });

  it('uma continuação logo depois não herda a pergunta nem o assunto anterior, mesmo depois de reiniciar', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    await send('bruno', DENTAL, sessaoId);
    expect(getSession(sessaoId)?.lastAnswer).toBeUndefined();
    expect((await send('bruno', 'e quando vence?', sessaoId)).perguntaReescrita).toBeUndefined();
    await send('bruno', DENTAL, sessaoId);
    await restart();
    await identifyAgain('bruno', sessaoId);
    expect((await send('bruno', 'e quando vence?', sessaoId)).perguntaReescrita).toBeUndefined();
    expect(texto).not.toHaveBeenCalled();
  });

  it('"quero marcar" logo depois de benefícios não é um pedido de férias', async () => {
    const sessaoId = await identify('ana');
    await send('ana', ALLOWANCE, sessaoId);
    expect((await send('ana', 'quero marcar', sessaoId)).respostas).not.toEqual([messages.vacationBooking('Ana')]);
    await send('ana', 'quantos dias de férias eu tenho?', sessaoId);
    expect((await send('ana', 'quero marcar', sessaoId)).respostas).toEqual([messages.vacationBooking('Ana')]);
  });
});
