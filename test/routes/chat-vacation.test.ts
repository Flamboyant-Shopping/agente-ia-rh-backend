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

// Férias da própria pessoa pelo POST /api/chat, com a fonte simulada, o banco em memória e o Claude falso

const QUESTION = 'quantos dias de férias eu tenho?';
const VALE = 'qual o valor do vale?';
const UNANSWERED = 'como funciona a PLR?';
/** Vai sempre para o Claude (chat-follow-up.test.ts) */
const TO_CLAUDE = 'Entrei antes do dia 20, vou receber o vale cheio?';
const ANA_PERIODS = [
  'Período de 01/12/2025 a 30/11/2026 (completo)',
  '- Para marcar: 20 dias',
  '- Já usados ou pagos: 10 dias',
  '',
  'Para marcar, alterar ou confirmar datas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
].join('\n');
const ANA_REPLY = `Ana, estas são as suas férias:\n\n${ANA_PERIODS}`;
const { stored: STORED } = messages.vacation;
const BOOK = 'Quero marcar as minhas férias';
const bookingReply = (name: string) =>
  `${name}, eu ainda não marco férias por aqui. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para ver isso com você.`;

/** Trechos que só existem na resposta com dados, nas datas do RM e na chapa */
const PRIVATE_DATA = [
  /Para marcar: /,
  /Já usados/,
  /Acumulados até/,
  /(em andamento|completo)\)/,
  /01\/12\/2025|30\/11\/2026|01\/08\/2025|31\/07\/2026/,
  /2025-12-01|2026-11-30|2025-08-01|2026-07-31/,
  /(?<![\w-])00(10[1-4]|20\d)(?![\w-])/,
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
  it('na camada 4, num balão só, sem Claude, dúvida nem alerta', async () => {
    const output = await send('ana', QUESTION, await identify('ana'));
    expect(output).toMatchObject({ camada: 4, respostas: [ANA_REPLY], transbordo: false, alerta: false, llmUsada: false });
    expect(output.custo).toEqual({ mensagensBot: 1, llmUsd: 0 });
    expect(queries).toBe(1);
    expect(sentToClaude()).toBe('[]');
    expect([listGaps(), listAlerts()]).toEqual([[], []]);
  });

  it('cada perfil recebe a situação dele', async () => {
    const ask = async (perfilId: string) => (await send(perfilId, QUESTION, await identify(perfilId))).respostas[0];
    const bruno = await ask('bruno');
    expect(bruno).toContain('Período de 01/08/2025 a 31/07/2026 (completo)');
    expect(bruno).toContain('Período de 01/08/2026 a 31/07/2027 (em andamento)\n- Acumulados até 30/11/2026: 10 dias');
    expect(await ask('carla')).toBe(messages.vacation.notFound);
    expect(await ask('diego')).toBe(messages.vacation.unavailable);
  });

  it('não guarda a resposta: cada pergunta consulta de novo', async () => {
    const sessaoId = await identify('ana');
    await send('ana', QUESTION, sessaoId);
    await send('ana', QUESTION, sessaoId);
    expect(queries).toBe(2);
  });

  it('a dúvida escrita antes da identificação só consulta depois dela', async () => {
    const { sessaoId } = await send('ana', QUESTION);
    await send('ana', QUESTION, sessaoId);
    expect(queries).toBe(0);
    const output = await send('ana', confirmacaoCerta('ana'), sessaoId);
    expect(output.respostas).toEqual([`Obrigado, Ana! Dados confirmados.\n\nEstas são as suas férias:\n\n${ANA_PERIODS}`]);
    expect(queries).toBe(1);
    await close();
    expect(repository.messagesOf(sessaoId).at(-1)?.text).toBe(`Obrigado, [NOME]! Dados confirmados. ${STORED}`);
    expectNoPrivateData([[...repository.conversations.values()], repository.messages]);
  });
});

describe('quando não consulta', () => {
  it.each(['none', 'sqlserver'] as const)('com %s, tudo continua como antes', async (kind) => {
    await restart(kind);
    const sessaoId = await identify('ana');
    const balance = await send('ana', 'qual meu saldo de férias?', sessaoId);
    expect(balance).toMatchObject({ camada: 4, respostas: [messages.personalData('Ana')] });
    const days = await send('ana', QUESTION, sessaoId);
    expect(days).toMatchObject({ camada: 8, respostas: [messages.noInformation('Ana')] });
    expect(listGaps().map(({ pergunta }) => pergunta)).toEqual([QUESTION]);
    expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(QUESTION);
    expect(queries).toBe(0);
  });

  it('não identificado, bloqueado e não cadastrado', async () => {
    const { sessaoId } = await send('ana', QUESTION);
    for (let attempt = 0; attempt < 3; attempt++) await send('ana', '01/01/2000, 999', sessaoId);
    expect(await send('ana', QUESTION, sessaoId)).toMatchObject({ camada: 2, estadoSessao: 'bloqueado' });
    expect((await send('nao-cadastrado', QUESTION)).camada).toBe(2);
    expect(queries).toBe(0);
  });

  it('em atendimento humano', async () => {
    const sessaoId = await identify('ana');
    await send('ana', 'quero falar com um atendente', sessaoId);
    expect(await send('ana', QUESTION, sessaoId)).toMatchObject({ camada: 3, respostas: [] });
    expect(queries).toBe(0);
  });

  it('pergunta sobre outra pessoa segue como antes', async () => {
    const sessaoId = await identify('ana');
    expect(await send('ana', 'quantos dias de férias o João tem?', sessaoId)).toMatchObject({
      camada: 8,
      respostas: [messages.noInformation('Ana')],
    });
    expect((await send('ana', 'qual o saldo de férias do João?', sessaoId)).respostas).toEqual([
      messages.personalDataNotCovered('Ana'),
    ]);
    expect(queries).toBe(0);
  });
});

describe('contagem de perguntas seguidas sem resposta', () => {
  it.each([
    ['ana', 'com dados, zera', false],
    ['carla', 'não encontrado, não muda', true],
    ['diego', 'indisponível, não muda', true],
  ])('%s: %s', async (perfilId, _name, handoff) => {
    const sessaoId = await identify(perfilId);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(false);
    for (let i = 0; i < 2; i++) expect((await send(perfilId, QUESTION, sessaoId)).transbordo).toBe(false);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(handoff);
  });
});

describe('pedido para marcar férias', () => {
  it.each(['none', 'sqlserver', 'simulated'] as const)('com %s, texto fixo, sem consulta, dúvida nem Claude', async (kind) => {
    await restart(kind);
    const sessaoId = await identify('ana');
    for (const message of [
      BOOK,
      'quero marcar minhas férias para 10/03/2027',
      'marcar agora',
      'quero tirar férias em janeiro',
      'pode marcar minhas férias?',
      'posso marcar férias?',
    ]) {
      expect(await send('ana', message, sessaoId)).toMatchObject({
        camada: 4,
        respostas: [bookingReply('Ana')],
        transbordo: false,
        llmUsada: false,
      });
    }
    expect(queries).toBe(0);
    expect(listGaps()).toEqual([]);
    expect(sentToClaude()).toBe('[]');
  });

  it('não muda a contagem de perguntas sem resposta', async () => {
    const sessaoId = await identify('ana');
    await send('ana', UNANSWERED, sessaoId);
    expect((await send('ana', BOOK, sessaoId)).transbordo).toBe(false);
    expect((await send('ana', UNANSWERED, sessaoId)).transbordo).toBe(true);
  });

  it('"quero marcar" sozinho só vale logo depois das férias', async () => {
    const sessaoId = await identify('ana');
    await send('ana', QUESTION, sessaoId);
    await send('ana', VALE, sessaoId);
    expect((await send('ana', 'quero marcar', sessaoId)).respostas).toEqual([messages.notUnderstood('Ana')]);
    await send('ana', QUESTION, sessaoId);
    expect((await send('ana', 'quero marcar', sessaoId)).respostas).toEqual([bookingReply('Ana')]);
  });

  it('escrito antes da identificação, é respondido depois dela, sem repetir o nome', async () => {
    const { sessaoId } = await send('ana', BOOK);
    expect((await send('ana', confirmacaoCerta('ana'), sessaoId)).respostas).toEqual([
      `Obrigado, Ana! Dados confirmados. ${messages.vacationBooking()}`,
    ]);
  });
});

// As mensagens do teste no simulador, na ordem, depois da identificação
describe('conversas do teste no simulador', () => {
  async function talk(perfilId: string, sent: string[]): Promise<ChatOutput[]> {
    const sessaoId = await identify(perfilId);
    const outputs: ChatOutput[] = [];
    for (const message of sent) outputs.push(await send(perfilId, message, sessaoId));
    // Nenhuma dessas mensagens é uma dúvida sem resposta, nem usa o Claude
    expect(listGaps()).toEqual([]);
    expect(sentToClaude()).toBe('[]');
    return outputs;
  }
  const textsOf = (outputs: ChatOutput[]) => outputs.map(({ respostas }) => respostas.join('|'));
  const handoffsOf = (outputs: ChatOutput[]) => outputs.map(({ transbordo }) => transbordo);

  it('Ana', async () => {
    const outputs = await talk('ana', [
      QUESTION,
      'Quero falar agora',
      BOOK,
      'Quero falar com um atendente para marcar as minhas férias',
    ]);
    expect(textsOf(outputs)).toEqual([ANA_REPLY, messages.talkOrAsk('Ana'), bookingReply('Ana'), messages.handoff('Ana')]);
    expect(handoffsOf(outputs)).toEqual([false, false, false, true]);
    expect(outputs.at(-1)?.estadoSessao).toBe('com-atendente');
  });

  it('Bruno: nunca é transferido', async () => {
    const outputs = await talk('bruno', [QUESTION, BOOK, 'Marcar agora', 'Marcar as minhas férias']);
    const [vacation, ...others] = textsOf(outputs);
    expect(vacation).toMatch(/^Bruno, estas são as suas férias:/);
    expect(others).toEqual(Array(3).fill(bookingReply('Bruno')));
    expect(handoffsOf(outputs)).toEqual(Array(4).fill(false));
    expect(outputs.every(({ estadoSessao }) => estadoSessao === 'identificado')).toBe(true);
  });

  it('Carla', async () => {
    const outputs = await talk('carla', [QUESTION, ...Array<string>(5).fill('Falar')]);
    expect(textsOf(outputs)).toEqual([messages.vacation.notFound, ...Array(5).fill(messages.talkOrAsk('Carla'))]);
    expect(handoffsOf(outputs)).toEqual(Array(6).fill(false));
  });

  it('Diego: o segundo "quero saber" já oferece o atendente', async () => {
    const outputs = await talk('diego', [
      'quantos dias de férias, eu ainda tenho?',
      'quero saber',
      'quero saber',
      'quero falar',
      'quero entender',
      'não entendo',
    ]);
    const notUnderstood = messages.notUnderstood('Diego');
    expect(textsOf(outputs)).toEqual([
      messages.vacation.unavailable,
      notUnderstood,
      `${notUnderstood} Se preferir, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para falar com você.`,
      messages.talkOrAsk('Diego'),
      notUnderstood,
      messages.talkOrAsk('Diego'),
    ]);
    expect(handoffsOf(outputs)).toEqual(Array(6).fill(false));
  });

  // Com simulated, a pessoa confirma os dados de novo depois de reiniciar, e a contagem recomeça
  it('com none, a segunda mensagem não entendida é reconhecida mesmo depois de reiniciar', async () => {
    await restart('none');
    const sessaoId = await identify('diego');
    await send('diego', 'quero saber', sessaoId);
    await restart('none');
    expect((await send('diego', 'quero saber', sessaoId)).respostas[0]).toContain(messages.notUnderstoodOffer);
  });
});

describe('privacidade', () => {
  it('o banco, as listas e o log não têm valores, datas nem chapa', async () => {
    for (const perfilId of ['ana', 'bruno', 'carla', 'diego']) await send(perfilId, QUESTION, await identify(perfilId));
    await close();
    expectNoPrivateData([[...repository.conversations.values()], repository.messages, repository.gaps, repository.alerts]);
    expectNoPrivateData([listGaps(), listAlerts()]);
    // Confere antes que o log do teste recebeu as linhas do chat e as do RM
    const text = JSON.stringify(logs);
    expect(text).toContain('mensagem do chat');
    expect(text).toContain('[rm] query finished');
    expect(text).toContain('[rm] query failed');
    expectNoPrivateData(text);
    expect(text).not.toContain(QUESTION);
  });

  it('grava o texto substituto com dados e em "não encontrado"; indisponível é gravado como saiu', async () => {
    const storedReply = async (perfilId: string) => {
      const sessaoId = await identify(perfilId);
      await send(perfilId, QUESTION, sessaoId);
      return () => repository.messagesOf(sessaoId).at(-1)?.text;
    };
    const [ana, carla, diego] = [await storedReply('ana'), await storedReply('carla'), await storedReply('diego')];
    await close();
    expect([ana(), carla(), diego()]).toEqual([STORED, STORED, messages.vacation.unavailable]);
  });

  it('nas mensagens seguintes, a pergunta e a resposta não vão para o Claude: resposta, reescrita e resumo', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', QUESTION, sessaoId);
    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalledTimes(1);
    await send('bruno', 'perdi meu cartão do vale', sessaoId);
    await send('bruno', 'e quanto custa isso?', sessaoId);
    expect(texto).toHaveBeenCalledTimes(1);
    await send('bruno', QUESTION, sessaoId);
    // Passa da janela da memória: as trocas mais antigas viram resumo
    for (let i = 0; i < 6; i++) await send('bruno', VALE, sessaoId);
    expect(texto.mock.calls.length).toBeGreaterThan(1);

    expect(sentToClaude()).not.toContain('quantos dias de férias');
    expect(sentToClaude()).not.toContain(STORED);
    expect(sentToClaude()).not.toContain(PRIVATE_QUESTIONS.vacation);
    expectNoPrivateData(sentToClaude());
  });

  it('uma continuação logo depois não herda a pergunta de férias nem o assunto anterior a ela', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    await send('bruno', QUESTION, sessaoId);
    expect(getSession(sessaoId)?.lastAnswer).toBeUndefined();
    const output = await send('bruno', 'e quando vence?', sessaoId);
    expect(output.perguntaReescrita).toBeUndefined();
    expect(texto).not.toHaveBeenCalled();
  });

  it('a conversa retomada depois de reiniciar mostra o texto substituto e continua sem herdar a pergunta', async () => {
    const sessaoId = await identify('ana');
    await send('ana', VALE, sessaoId);
    await send('ana', QUESTION, sessaoId);
    expect(getSession(sessaoId)?.history.at(-1)?.replies).toEqual([STORED]);
    await restart();
    await identifyAgain('ana', sessaoId);

    const output = await send('ana', 'e quando vence?', sessaoId);
    expect(output).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
    expect(output.perguntaReescrita).toBeUndefined();
    expect(texto).not.toHaveBeenCalled();
    expect(getSession(sessaoId)?.history).toContainEqual(
      expect.objectContaining({ question: PRIVATE_QUESTIONS.vacation, replies: [STORED] }),
    );
    expect(repository.messagesOf(sessaoId).map(({ text }) => text)).toContain(STORED);
    expectNoPrivateData(getSession(sessaoId));
  });
});
