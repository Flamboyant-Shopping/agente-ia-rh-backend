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
import { confirmacaoCerta, ids } from '../helpers/app.js';
import { montarGeradorFalso } from '../helpers/fake-chat.js';
import { MemoryConversationRepository } from '../helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from '../helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from '../helpers/memory-records.js';
import { MemoryRetentionRepository } from '../helpers/memory-retention.js';
import { observedRmSource } from '../helpers/rm-source.js';

// Conversas que passam por mais de um assunto do RM: continuações e dúvidas escritas antes da identificação. As frases
// estão em own-data-question.test.ts, e cada assunto, em chat-vacation, chat-benefits e chat-payment

const SALARY = 'Qual é o meu salário?';
const INSS = 'quanto desconta de INSS do meu salário?';
const THIRTEENTH = 'quanto eu recebi de 13º?';
const VACATION = 'quantos dias de férias eu tenho?';
const TRANSPORT = 'quanto é o meu vale transporte?';
const FOOD = 'quanto é o meu vale alimentação?';
const VALE = 'qual o valor do vale?';
const HEALTH_PLAN = 'como funciona o plano de saúde?';
const WRONG = '01/01/2000, 999';
const CONFIRMED = 'Obrigado, Ana! Dados confirmados.';
const WHICH = 'Qual vale você quer consultar: alimentação, refeição ou transporte?';
const offerOf = (topics: string) => `Você também perguntou sobre ${topics}. Quer que eu responda?`;
/** Os valores fictícios da Ana e do Bruno usados aqui */
const AMOUNTS = /2\.?134[.,]5|187,00|1\.?222[.,]00|855[.,]40?|366[.,]60?|387[.,]20?/;

const { gerador, resposta, texto } = montarGeradorFalso(
  {
    resposta: async () => ({
      resposta: 'Resposta do Claude.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-valor'],
    }),
    texto: async () => 'Qual o valor do vale?',
  },
  { callsPerMinute: 1000 },
);
const sentToClaude = () =>
  JSON.stringify([...resposta.mock.calls, ...texto.mock.calls].map(([sent]) => sent.map(({ content }) => content)));

let app: FastifyInstance;
let isOpen = false;
let queries = 0;
let logs: unknown[][] = [];
let repository: MemoryConversationRepository;

async function start(kind: RmSourceKind = 'simulated') {
  const records = new MemoryRecordsRepository(repository);
  app = await buildApp({
    logger: false,
    gerador,
    armazenamento: new MemoryStateStorage(),
    rmSource: observedRmSource(kind, () => {
      queries += 1;
    }),
    database: {
      url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
      createClient: async () => ({
        $queryRaw: async () => {},
        $disconnect: async () => {},
        conversations: repository,
        records,
        retention: new MemoryRetentionRepository(records),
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

async function restart(kind: RmSourceKind) {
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

const replyTo = async (perfilId: string, mensagem: string, sessaoId: string) => {
  const { respostas } = await send(perfilId, mensagem, sessaoId);
  expect(respostas).toHaveLength(1);
  return respostas[0];
};

/** Escreve as dúvidas depois da saudação e confirma os dados */
async function identify(perfilId: string, ...questions: string[]): Promise<{ sessaoId: string; reply: string }> {
  const { sessaoId } = await send(perfilId, 'oi');
  for (const question of questions) {
    expect(await replyTo(perfilId, question, sessaoId)).toBe(messages.verificationReminder);
  }
  return { sessaoId, reply: await replyTo(perfilId, confirmacaoCerta(perfilId), sessaoId) };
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
  await start();
});

afterEach(close);

describe('continuação de uma resposta com os dados da pessoa', () => {
  it('conversa do Bruno: vale transporte, "E refeição?" e os dois separados', async () => {
    const { sessaoId } = await identify('bruno');
    expect(await replyTo('bruno', TRANSPORT, sessaoId)).toContain('- Valor entregue: R$ 387,20');
    const meal = await replyTo('bruno', 'E refeição?', sessaoId);
    expect(meal).toContain('- Vale refeição (restaurante): R$ 366,60');
    expect(meal).not.toContain('R$ 855,40');
    const both = await replyTo('bruno', 'E alimentação separado de refeição?', sessaoId);
    expect(both).toContain('- Vale alimentação (mercado): R$ 855,40\n- Vale refeição (restaurante): R$ 366,60');
    expect(queries).toBe(3);
    expect(sentToClaude()).toBe('[]');
    expect(listGaps()).toEqual([]);
    expect(getSession(sessaoId)?.history.at(-1)).toEqual({
      question: PRIVATE_QUESTIONS.benefits,
      replies: [messages.benefits.stored],
      stored: expect.anything(),
    });
  });

  it.each([
    ['e o de alimentação?', 'R$ 855,40'],
    ['e o transporte?', 'R$ 387,20'],
    ['e o odontológico?', 'R$ 87,65'],
    ['e o INSS?', 'R$ 235,61'],
    ['e o imposto de renda?', 'R$ 16,77'],
    ['e o FGTS?', 'R$ 231,04'],
    ['e o líquido?', 'R$ 2.199,39'],
    ['e as férias?', 'estas são as suas férias'],
    ['e o 13º?', 'R$ 1.444,00'],
    ['e o vale?', messages.benefits.whichAllowance('Bruno')],
  ])('"%s" depois de férias, benefícios, pagamento e 13º', async (followUp, expected) => {
    const { sessaoId } = await identify('bruno');
    for (const question of [VACATION, FOOD, SALARY, THIRTEENTH]) {
      await send('bruno', question, sessaoId);
      const output = await send('bruno', followUp, sessaoId);
      expect(output).toMatchObject({ camada: 4, llmUsada: false });
      expect(output.respostas[0]).toContain(expected);
    }
  });

  it.each(['E o do João?', 'e o dele?', 'e o salário do João?'])('"%s" não consulta', async (followUp) => {
    const { sessaoId } = await identify('bruno');
    await send('bruno', TRANSPORT, sessaoId);
    const output = await send('bruno', followUp, sessaoId);
    expect(JSON.stringify(output.respostas)).not.toContain('folha de novembro');
    expect(queries).toBe(1);
  });

  it('só vale na mensagem seguinte', async () => {
    const { sessaoId } = await identify('bruno');
    expect((await send('bruno', 'e refeição?', sessaoId)).camada).not.toBe(4);
    await send('bruno', TRANSPORT, sessaoId);
    await send('bruno', 'obrigado', sessaoId);
    expect((await send('bruno', 'e refeição?', sessaoId)).camada).not.toBe(4);
    expect(queries).toBe(1);
  });

  it.each(['none', 'sqlserver'] as const)('com %s, não existe', async (kind) => {
    await restart(kind);
    const { sessaoId } = await identify('bruno');
    await send('bruno', TRANSPORT, sessaoId);
    expect((await send('bruno', 'e o INSS?', sessaoId)).camada).not.toBe(4);
    expect(queries).toBe(0);
  });
});

describe('pergunta sobre si mesmo que não era reconhecida', () => {
  it('desconto do seguro de vida, com erro de digitação: consta na folha, sem o valor', async () => {
    const question = 'Qual foi o desconto do segura de vida no meu último salário?';
    expect(await replyTo('ana', question, (await identify('ana')).sessaoId)).toBe(
      `Ana, o seguro de vida consta na sua folha de novembro de 2026, mas eu não mostro o valor por aqui.\n\n${messages.benefits.closing}`,
    );
    expect(await replyTo('bruno', question, (await identify('bruno')).sessaoId)).toContain('não encontrei seguro de vida');
  });

  it('com "meu" e sem ser entendida, sugere perguntas; sobre outra pessoa, só os próprios dados', async () => {
    const { sessaoId } = await identify('ana');
    expect(await replyTo('ana', 'quanto o meu salário rendeu?', sessaoId)).toBe(messages.unclearPayment('Ana'));
    expect(await replyTo('ana', 'qual é o salário do João?', sessaoId)).toBe(messages.ownDataOnly('salary', 'Ana'));
    expect(await replyTo('ana', 'qual é o salário do meu gestor?', sessaoId)).toBe(messages.ownDataOnly('salary', 'Ana'));
    expect(queries).toBe(0);
    expect(sentToClaude()).toBe('[]');
    expect(listGaps()).toEqual([]);
  });
});

describe('dúvidas escritas antes da identificação', () => {
  /** A conversa da Ana, até a confirmação certa */
  async function askBeforeVerification(): Promise<{ sessaoId: string; reply: string }> {
    const { sessaoId } = await send('ana', 'oi');
    for (const question of [SALARY, 'Qual é o valor do meu vale?', 'Vale']) await send('ana', question, sessaoId);
    expect(await replyTo('ana', WRONG, sessaoId)).toBe(messages.verificationFailed(2));
    return { sessaoId, reply: await replyTo('ana', confirmacaoCerta('ana'), sessaoId) };
  }

  it('conversa da Ana: pergunta qual vale, cita o salário, e "Sim" responde', async () => {
    const { sessaoId, reply } = await askBeforeVerification();
    expect(reply).toBe(`${CONFIRMED} ${WHICH} ${offerOf('salário')}`);
    expect(queries).toBe(0);
    const answer = await replyTo('ana', 'Sim', sessaoId);
    expect(answer).toContain('Ana, o seu salário no cadastro é de R$ 2.134,50.');
    expect(answer).not.toContain('Você também perguntou');
    expect(queries).toBe(1);
    expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(PRIVATE_QUESTIONS.payment);
    expect(getSession(sessaoId)?.offeredQuestions).toBeUndefined();
    expect(sentToClaude()).toBe('[]');
    expect([listGaps(), listAlerts()]).toEqual([[], []]);
  });

  it('quem responde qual vale continua com a oferta', async () => {
    const { sessaoId } = await askBeforeVerification();
    const food = await replyTo('ana', 'alimentação', sessaoId);
    expect(food).toContain('- Vale alimentação (mercado): R$ 1.222,00');
    expect(food.endsWith(`\n\n${offerOf('salário')}`)).toBe(true);
    expect(await replyTo('ana', 'sim, por favor', sessaoId)).toContain('R$ 2.134,50');
  });

  it('férias, benefícios, pagamento e 13º são guardados, e cada "sim" responde uma', async () => {
    const { sessaoId, reply } = await identify('ana', VACATION, INSS, FOOD);
    expect(reply).toContain(`${CONFIRMED}\n\nEste é o seu vale alimentação`);
    expect(reply.endsWith(`\n\n${offerOf('férias e INSS')}`)).toBe(true);
    // Só o assunto das outras, sem nenhum valor
    expect(reply).not.toContain('R$ 187,00');
    const inss = await replyTo('ana', 'sim', sessaoId);
    expect(inss).toContain('R$ 187,00');
    expect(inss.endsWith(offerOf('férias'))).toBe(true);
    expect(await replyTo('ana', 'quero', sessaoId)).toContain('estas são as suas férias');
    expect((await identify('ana', THIRTEENTH, SALARY)).reply).toContain(offerOf('13º'));
  });

  it('responde a última que entende', async () => {
    const { reply } = await identify('ana', SALARY, 'xpto abcd efgh ijkl mnop qrst?');
    expect(reply).toContain('O seu salário no cadastro é de R$ 2.134,50.');
    expect(reply).toContain(offerOf('"xpto abcd efgh ijkl mnop..."'));
  });

  it('"não" encerra a oferta, que só vale na mensagem seguinte', async () => {
    const { sessaoId } = await askBeforeVerification();
    expect(await replyTo('ana', 'não', sessaoId)).toBe(messages.offerDeclined);
    await send('ana', 'sim', sessaoId);
    const other = await askBeforeVerification();
    await send('ana', 'obrigado', other.sessaoId);
    await send('ana', 'sim', other.sessaoId);
    expect(queries).toBe(0);
  });

  it('com none, o "sim" também responde, com a base', async () => {
    await restart('none');
    const { sessaoId, reply } = await identify('bruno', VALE, HEALTH_PLAN);
    expect(reply).toContain(offerOf('Vale Alimentação / Refeição'));
    expect(ids(await send('bruno', 'sim', sessaoId))).toEqual(['va-valor']);
    expect(queries).toBe(0);
  });

  it('nenhum valor vai para o banco nem para o log, e a dúvida oferecida só fica no estado enquanto vale', async () => {
    const { sessaoId } = await askBeforeVerification();
    await vi.waitFor(() => expect(JSON.stringify(repository.conversations.get(sessaoId))).toContain('offeredQuestions'));
    await send('ana', 'Sim', sessaoId);
    await close();
    const conversation = JSON.stringify(repository.conversations.get(sessaoId));
    expect(conversation).not.toContain('offeredQuestions');
    expect(conversation).not.toContain(SALARY);
    const stored = repository.messagesOf(sessaoId).map(({ text }) => text);
    // A dúvida entra no lugar do "sim", e o texto substituto, no lugar da resposta
    expect(stored.slice(-2)).toEqual([SALARY, messages.payment.stored]);
    for (const content of [conversation, JSON.stringify(stored), JSON.stringify(logs)]) expect(content).not.toMatch(AMOUNTS);
    expect(JSON.stringify(logs)).toContain('mensagem do chat');
    expect(JSON.stringify(logs)).not.toContain(SALARY);
  });
});
