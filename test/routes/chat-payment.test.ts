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

// Pagamento e cadastro da própria pessoa pelo POST /api/chat, com a fonte simulada, o banco em memória e o Claude falso.
// Os textos de cada situação estão em rm-payment-reply.test.ts, e as frases, em payment-question.test.ts

const SALARY = 'qual é o meu salário?';
const LAST_PAYMENT = 'quanto eu recebi no último pagamento?';
const QUESTIONS = [
  SALARY,
  LAST_PAYMENT,
  'quanto desconta de INSS do meu salário?',
  'qual é o valor do meu imposto de renda?',
  'qual é o valor do meu FGTS mensal?',
  'quando cai o meu salário?',
  'em qual banco eu recebo?',
  'há quanto tempo eu trabalho aqui?',
];
/** Tem consulta própria no RM */
const THIRTEENTH = 'quanto eu recebi de 13º?';
const THIRTEENTH_QUESTIONS = [
  THIRTEENTH,
  'quanto vou receber de 13º?',
  'quando sai o meu décimo terceiro?',
  'já caiu a segunda parcela do meu 13º?',
  'quando sai o 13º?',
  'quando cai o 13º salário?',
];
const FGTS_BALANCE = 'qual é o saldo do meu FGTS?';
const ACCOUNT = 'qual é a minha agência e a minha conta?';
const FIXED = [FGTS_BALANCE, ACCOUNT];
const VALE = 'qual o valor do vale?';
const UNANSWERED = 'como funciona a PLR?';
/** Vai sempre para o Claude (chat-follow-up.test.ts) */
const TO_CLAUDE = 'Entrei antes do dia 20, vou receber o vale cheio?';
const { stored: STORED, closing } = messages.payment;
const CLOSING = `\n\n${closing}`;

/** Trechos que só existem na resposta com dados, os valores fictícios e a chapa */
const PRIVATE_DATA = [
  /folha de novembro/,
  /folha recente/,
  /Total de créditos|Total de descontos|Valor líquido/,
  /Banco Fict/,
  /01\/12\/2021|01\/08\/2023|30\/11\/2026|2021-12-01|2023-08-01/,
  /2\.?134[.,]5|2\.?347[.,]95|274[.,]65|2\.?073[.,]3|170[.,]76|187,00/,
  // Os ids das sessões e os segundos de um horário também têm números: fora da procura
  /(?<![\w-])2\.?888(?![\w-])|688[.,]61|2\.?199[.,]39|235[.,]61|(?<!\d:)16[.,]77|231[.,]04/,
  /seu 13º de 20|[12]ª parcela|1\.?067[.,]25|(?<![\w-])1\.?444(?![\w-])|1\.?208[.,]39/,
  /19\/11\/2026|18\/12\/2026|2026-11-19(?!T)|2026-12-18(?!T)/,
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
    const output = await send('ana', LAST_PAYMENT, await identify('ana'));
    expect(output).toMatchObject({
      camada: 4,
      respostas: [
        `Ana, esta é a sua folha de novembro de 2026, paga em 30/11/2026:\n- Total de créditos: R$ 2.347,95\n- Total de descontos: R$ 274,65\n- Valor líquido: R$ 2.073,30${CLOSING}`,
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

  it.each([
    [
      'bruno',
      ['R$ 2.888,00', 'R$ 2.199,39', 'R$ 235,61', 'R$ 16,77', 'R$ 231,04', '30/11/2026', 'Banco Fictício', '01/08/2023'],
    ],
    [
      'ana',
      ['R$ 2.134,50', 'R$ 2.073,30', 'R$ 187,00', 'não houve desconto', 'R$ 170,76', '30/11/2026', 'Banco Fictício', '01/12/2021'],
    ],
    ['carla', QUESTIONS.map(() => 'não encontrei os seus dados de pagamento e cadastro')],
    ['diego', QUESTIONS.map(() => messages.payment.unavailable)],
  ])('%s recebe a situação dele em cada assunto', async (perfilId, expected) => {
    const sessaoId = await identify(perfilId);
    for (const [index, question] of QUESTIONS.entries()) {
      const output = await send(perfilId, question, sessaoId);
      expect(output.camada).toBe(4);
      expect(output.respostas[0]).toContain(expected[index]);
    }
    expect(queries).toBe(QUESTIONS.length);
  });

  // O fim da resposta depende do ano atual: está em rm-payment-reply.test.ts, com a data fixa
  it.each([
    ['ana', '1ª parcela: R$ 1.067,25, paga em 19/11/2026\n- 2ª parcela: ainda não aparece no sistema'],
    ['bruno', '1ª parcela: R$ 1.444,00, paga em 19/11/2026\n- 2ª parcela: R$ 1.208,39, paga em 18/12/2026'],
    ['carla', 'Carla, não encontrei nenhum pagamento recente do seu 13º.'],
    ['diego', messages.payment.thirteenthUnavailable],
  ])('13º: %s recebe a situação dele em cada forma de perguntar', async (perfilId, expected) => {
    const sessaoId = await identify(perfilId);
    for (const question of THIRTEENTH_QUESTIONS) {
      const output = await send(perfilId, question, sessaoId);
      expect(output).toMatchObject({ camada: 4, llmUsada: false, transbordo: false, alerta: false });
      expect(output.respostas).toHaveLength(1);
      expect(output.respostas[0]).toContain(expected);
      expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(PRIVATE_QUESTIONS.payment);
    }
    expect(queries).toBe(THIRTEENTH_QUESTIONS.length);
    expect(sentToClaude()).toBe('[]');
    expect(listGaps()).toEqual([]);
  });

  it('saldo do FGTS e agência ou conta têm texto fixo, sem consultar', async () => {
    const sessaoId = await identify('ana');
    expect((await send('ana', FGTS_BALANCE, sessaoId)).respostas).toEqual([messages.payment.fgtsBalance('Ana') + CLOSING]);
    expect((await send('ana', ACCOUNT, sessaoId)).respostas).toEqual([messages.payment.bankAccount('Ana') + CLOSING]);
    expect(queries).toBe(0);
    expect(sentToClaude()).toBe('[]');
  });

  it('a dúvida escrita antes da identificação só consulta depois dela, sem repetir o nome', async () => {
    const { sessaoId } = await send('ana', SALARY);
    expect(queries).toBe(0);
    const [reply] = (await send('ana', confirmacaoCerta('ana'), sessaoId)).respostas;
    expect(reply).toContain('Obrigado, Ana! Dados confirmados.\n\nO seu salário no cadastro é de R$ 2.134,50.');
    await close();
    expect(repository.messagesOf(sessaoId).at(-1)?.text).toBe(`Obrigado, [NOME]! Dados confirmados. ${STORED}`);
  });

  // As mais curtas ("em qual banco eu recebo?") não passam na regra geral da dúvida pendente
  it.each([
    [SALARY, 'O seu salário no cadastro é de R$ 2.134,50.', 1],
    ['meu salário', 'O seu salário no cadastro é de R$ 2.134,50.', 1],
    [LAST_PAYMENT, 'Esta é a sua folha de novembro de 2026, paga em 30/11/2026:', 1],
    ['quanto desconta de INSS do meu salário?', 'O desconto de INSS na sua folha de novembro de 2026 foi de R$ 187,00.', 1],
    ['qual é o valor do meu imposto de renda?', 'Consultei a sua folha de novembro de 2026: não houve desconto', 1],
    ['qual é o valor do meu FGTS mensal?', 'O depósito do seu FGTS sobre a folha de novembro de 2026 é de R$ 170,76.', 1],
    ['quando cai o meu salário?', 'A sua última folha, de novembro de 2026, foi paga em 30/11/2026.', 1],
    ['em qual banco eu recebo?', 'O seu salário é depositado no Banco Fictício de Teste.', 1],
    ['há quanto tempo eu trabalho aqui?', 'A sua admissão foi em 01/12/2021. Você trabalha aqui há', 1],
    [THIRTEENTH, 'Este é o seu 13º de 2026, já com os descontos:', 1],
    ['quando sai o meu 13º?', 'Este é o seu 13º de 2026, já com os descontos:', 1],
    ['meu 13º', 'Este é o seu 13º de 2026, já com os descontos:', 1],
    [FGTS_BALANCE, 'O saldo do seu FGTS aparece no aplicativo FGTS, da Caixa.', 0],
    [ACCOUNT, 'Por segurança, eu não mostro agência nem conta.', 0],
  ])('"%s", escrita antes da identificação, é respondida logo depois dela', async (question, expected, expectedQueries) => {
    const { sessaoId } = await send('ana', question);
    expect(queries).toBe(0);
    const output = await send('ana', confirmacaoCerta('ana'), sessaoId);
    expect(output).toMatchObject({ camada: 4, llmUsada: false });
    expect(output.respostas).toHaveLength(1);
    // Com dados, a resposta começa em outro parágrafo; os textos fixos seguem na mesma linha
    const separator = expectedQueries > 0 ? '\n\n' : ' ';
    expect(output.respostas[0]).toContain(`Obrigado, Ana! Dados confirmados.${separator}${expected}`);
    expect(output.respostas[0].match(/Ana/g)).toHaveLength(1);
    expect(queries).toBe(expectedQueries);
    expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(PRIVATE_QUESTIONS.payment);
    await close();
    expectNoPrivateData([[...repository.conversations.values()], repository.messages]);
    expect(sentToClaude()).toBe('[]');
  });

  it('escrita no lugar da confirmação, também é guardada', async () => {
    const { sessaoId } = await send('ana', 'oi');
    expect((await send('ana', SALARY, sessaoId)).respostas).toEqual([messages.verificationReminder]);
    const [reply] = (await send('ana', confirmacaoCerta('ana'), sessaoId)).respostas;
    expect(reply).toContain('O seu salário no cadastro é de R$ 2.134,50.');
  });

  it.each(['none', 'sqlserver'] as const)('com %s, as perguntas curtas continuam sem ficar guardadas', async (kind) => {
    await restart(kind);
    for (const question of [SALARY, 'em qual banco eu recebo?', FGTS_BALANCE, ACCOUNT]) {
      const { sessaoId } = await send('ana', question);
      expect(getSession(sessaoId)?.pendingQuestions).toEqual([]);
      const { respostas } = await send('ana', confirmacaoCerta('ana'), sessaoId);
      expect(respostas).toEqual([messages.verified('Ana')]);
    }
    expect(queries).toBe(0);
  });
});

describe('perguntas que não consultam', () => {
  it('sobre outra pessoa: só mostra os próprios dados, com o exemplo do assunto', async () => {
    const sessaoId = await identify('ana');
    const questions = [
      ['qual é o salário do João?', 'salary'],
      ['quanto o João paga de INSS?', 'inss'],
      ['qual é o FGTS do João?', 'fgts'],
      ['quando cai o pagamento do João?', 'payment-date'],
      ['quanto o João recebeu de 13º?', 'thirteenth-salary'],
      ['quando sai o 13º da Maria?', 'thirteenth-salary'],
    ] as const;
    for (const [index, [question, subject]] of questions.entries()) {
      const output = await send('ana', question, sessaoId);
      // Do terceiro em diante, com o aviso (chat-other-person.test.ts)
      const notice = index >= 2 ? ` ${messages.repeatedOtherPersonRequests}` : '';
      const reply = messages.ownDataOnly(subject, 'Ana') + notice;
      expect(output).toMatchObject({ camada: 4, respostas: [reply], transbordo: false });
    }
    expect(queries).toBe(0);
    expect(listGaps()).toEqual([]);
    expect(sentToClaude()).toBe('[]');
  });

  it.each(['quero ver o meu holerite', 'qual é o meu horário?', 'onde eu trabalho?'])(
    '"%s" recebe o texto novo de dados pessoais',
    async (question) => {
      const output = await send('ana', question, await identify('ana'));
      expect(output).toMatchObject({
        camada: 4,
        respostas: [
          'Ana, eu ainda não consulto holerite, banco de horas, horário, escala nem local de trabalho. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
        ],
      });
      expect(queries).toBe(0);
    },
  );

  it('regra geral continua sem resposta, com dúvida registrada', async () => {
    const question = 'como é calculado o INSS da minha folha?';
    expect((await send('ana', question, await identify('ana'))).camada).toBe(8);
    expect(listGaps().map(({ pergunta }) => pergunta)).toEqual([question]);
    expect(queries).toBe(0);
  });

  it('o que a base responde continua com ela', async () => {
    const output = await send('bruno', 'O vale alimentação é descontado no contracheque?', await identify('bruno'));
    expect(output.itensUsados?.map(({ id }) => id)).toEqual(['va-contracheque']);
    expect(queries).toBe(0);
  });

  it('ofensa junto com o assunto continua gerando o alerta', async () => {
    const output = await send('ana', 'cadê o meu pagamento, seu idiota?', await identify('ana'));
    expect(output).toMatchObject({ camada: 5, alerta: true });
  });

  it.each([
    ['simulated', messages.personalDataNotCovered],
    ['none', messages.personalData],
  ] as const)('com %s, o tema de dado pessoal devolvido pelo Claude usa o texto certo', async (kind, text) => {
    await restart(kind);
    resposta.mockImplementationOnce(async () => ({ resposta: 'x', tema: 'dado-pessoal', confianca: 1, itensUsados: [] }));
    const output = await send('bruno', TO_CLAUDE, await identify('bruno'));
    expect(output).toMatchObject({ camada: 7, respostas: [text('Bruno')] });
  });

  it.each(['none', 'sqlserver'] as const)('com %s, nenhum dado; sobre outra pessoa, a recusa fixa', async (kind) => {
    await restart(kind);
    for (const question of [...QUESTIONS, ...FIXED]) {
      const sessaoId = await identify('ana');
      const output = await send('ana', question, sessaoId);
      // Só as que citam salário já tinham resposta na camada 4
      if (/salário/.test(question)) expect(output.respostas).toEqual([messages.personalData('Ana')]);
      else expect(output.camada).not.toBe(4);
      expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(question);
      clearEmployeeControl();
    }
    for (const question of [...THIRTEENTH_QUESTIONS, 'quando sai o 13º salário?']) {
      const output = await send('ana', question, await identify('ana'));
      expect(output).toMatchObject({ camada: 4, respostas: [messages.personalData('Ana')] });
      clearEmployeeControl();
    }
    const aboutAnother = await send('ana', 'qual é o salário do João?', await identify('ana'));
    expect(aboutAnother).toMatchObject({ camada: 4, respostas: [messages.otherPersonData('Ana')] });
    expect(queries).toBe(0);
  });

  it('não identificado e em atendimento humano', async () => {
    await send('ana', SALARY);
    const sessaoId = await identify('ana');
    await send('ana', 'atendente', sessaoId);
    expect(await send('ana', SALARY, sessaoId)).toMatchObject({ camada: 3, respostas: [] });
    expect(queries).toBe(0);
  });
});

describe('contagem de perguntas seguidas sem resposta', () => {
  it.each([
    ['ana', SALARY, 'com dados, zera', false],
    ['ana', THIRTEENTH, '13º com dados, zera', false],
    ['carla', THIRTEENTH, '13º não encontrado, não muda', true],
    ['ana', FGTS_BALANCE, 'texto fixo, não muda', true],
    ['ana', 'qual é o salário do João?', 'só os próprios dados, não muda', true],
    ['carla', SALARY, 'não encontrado, não muda', true],
    ['diego', SALARY, 'indisponível, não muda', true],
  ])('%s, "%s": %s', async (perfilId, question, _name, handoff) => {
    const sessaoId = await identify(perfilId);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(false);
    expect((await send(perfilId, question, sessaoId)).transbordo).toBe(false);
    expect((await send(perfilId, UNANSWERED, sessaoId)).transbordo).toBe(handoff);
  });
});

describe('privacidade', () => {
  it('o banco, as listas e o log não têm valores, datas, banco nem chapa, e o log também não tem a pergunta', async () => {
    for (const perfilId of ['ana', 'bruno', 'carla', 'diego']) {
      const sessaoId = await identify(perfilId);
      for (const question of [...QUESTIONS, THIRTEENTH, ...FIXED]) await send(perfilId, question, sessaoId);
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
    for (const question of [...QUESTIONS, THIRTEENTH, ...FIXED]) expect(text).not.toContain(question);
  });

  it('grava o texto substituto; só o indisponível e os textos fixos são gravados como saíram', async () => {
    const texts: (string | undefined)[] = [];
    for (const [perfilId, question] of [['ana', SALARY], ['carla', SALARY], ['diego', SALARY], ['ana', ACCOUNT]]) {
      const sessaoId = await identify(perfilId);
      await send(perfilId, question, sessaoId);
      expect(getSession(sessaoId)?.history.at(-1)?.question).toBe(PRIVATE_QUESTIONS.payment);
      texts.push(getSession(sessaoId)?.history.at(-1)?.replies[0]);
    }
    expect(texts.slice(0, 3)).toEqual([STORED, STORED, messages.payment.unavailable]);
    expect(texts[3]).toContain('eu não mostro agência nem conta');
    expect(STORED).toBe(
      'Informações de pagamento e cadastro consultadas no RM. Por segurança, os valores não ficam gravados.',
    );
  });

  it('a pergunta fica na tabela de mensagens, e o estado da conversa só tem a marca', async () => {
    const sessaoId = await identify('ana');
    await send('ana', SALARY, sessaoId);
    await close();
    const fromEmployee = repository.messagesOf(sessaoId).filter(({ author }) => author === 'employee');
    expect(fromEmployee.at(-1)?.text).toBe(SALARY);
    const conversation = JSON.stringify(repository.conversations.get(sessaoId));
    expect(conversation).toContain(PRIVATE_QUESTIONS.payment);
    expect(conversation).not.toContain(SALARY);
  });

  it.each([false, true])('a pergunta e a resposta nunca vão para o Claude (reiniciando: %s)', async (isRestarted) => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    for (const question of [SALARY, LAST_PAYMENT, THIRTEENTH, ACCOUNT]) await send('bruno', question, sessaoId);
    if (isRestarted) {
      await restart();
      // A identificação pelo RM se perde no reinício: a pessoa confirma de novo, na mesma conversa
      await send('bruno', 'oi', sessaoId);
      expect(await send('bruno', confirmacaoCerta('bruno'), sessaoId)).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
    }
    await send('bruno', TO_CLAUDE, sessaoId);
    expect(resposta).toHaveBeenCalled();
    await send('bruno', 'perdi meu cartão do vale', sessaoId);
    await send('bruno', 'e quanto custa isso?', sessaoId);
    const rewrites = texto.mock.calls.length;
    expect(rewrites).toBeGreaterThan(0);
    // Passa da janela da memória: as trocas mais antigas viram resumo
    for (let i = 0; i < 6; i++) await send('bruno', VALE, sessaoId);
    expect(texto.mock.calls.length).toBeGreaterThan(rewrites);
    for (const secret of [SALARY, LAST_PAYMENT, THIRTEENTH, ACCOUNT, STORED, PRIVATE_QUESTIONS.payment, 'agência nem conta']) {
      expect(sentToClaude()).not.toContain(secret);
    }
    expectNoPrivateData(sentToClaude());
  });

  it('uma continuação logo depois não herda o assunto anterior, e "quero marcar" não é um pedido de férias', async () => {
    const sessaoId = await identify('ana');
    await send('ana', VALE, sessaoId);
    await send('ana', SALARY, sessaoId);
    expect(getSession(sessaoId)?.lastAnswer).toBeUndefined();
    expect((await send('ana', 'e quando vence?', sessaoId)).perguntaReescrita).toBeUndefined();
    await send('ana', SALARY, sessaoId);
    expect((await send('ana', 'quero marcar', sessaoId)).respostas).not.toEqual([messages.vacationBooking('Ana')]);
  });
});
