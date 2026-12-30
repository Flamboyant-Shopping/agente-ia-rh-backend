import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { env } from '../../src/env.js';
import { clearEmployeeControl } from '../../src/pipeline/employee-control.js';
import { identityOf } from '../../src/pipeline/identities.js';
import { messages } from '../../src/pipeline/messages.js';
import type { ChatOutput } from '../../src/pipeline/pipeline.js';
import { clearRecords } from '../../src/pipeline/records.js';
import { clearSessions, getSession } from '../../src/pipeline/sessions.js';
import { memoryFor } from '../../src/rag/memory.js';
import { NoRmSource, type EmployeeKey, type RmSourceKind } from '../../src/rm/rm-source.js';
import { SIMULATED_PEOPLE, SimulatedRmSource, type SimulatedPerson } from '../../src/rm/simulated-source.js';
import { NAME_MARK } from '../../src/security/own-name.js';
import { NOT_STORED_TEXT } from '../../src/security/storable-text.js';
import { MemoryStateStorage } from '../../src/storage/memory-storage.js';
import { confirmacaoCerta, ids } from '../helpers/app.js';
import { montarGeradorFalso } from '../helpers/fake-chat.js';
import { MemoryConversationRepository } from '../helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from '../helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from '../helpers/memory-records.js';
import { MemoryRetentionRepository } from '../helpers/memory-retention.js';
import { simulatedLink, simulatedPerson, verificationOf } from '../helpers/rm-people.js';
import { observedRmSource } from '../helpers/rm-source.js';

// Identificação pelo RM no POST /api/chat, com a fonte simulada, o banco em memória e o Claude falso. As pessoas de
// rm-people.ts usam o celular do perfil Bruno

const VACATION = 'quantos dias de férias eu tenho?';
const VALE = 'qual o valor do vale?';
const HEALTH_PLAN = 'qual é o meu plano de saúde?';
const UNANSWERED = 'como funciona a PLR?';
/** Vai sempre para o Claude (chat-follow-up.test.ts) */
const TO_CLAUDE = 'Entrei antes do dia 20, vou receber o vale cheio?';
const WRONG = '01/01/2000, 999';
const HOUR = 60 * 60 * 1000;
const OFFLINE = { status: 'unavailable', reason: 'connection-failed' } as const;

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
const sentToClaude = () =>
  JSON.stringify([...resposta.mock.calls, ...texto.mock.calls].map(([sent]) => sent.map(({ content }) => content)));

let app: FastifyInstance;
let isOpen = false;
let kind: RmSourceKind;
let source: SimulatedRmSource;
/** Coligada e chapa de cada consulta aos dados da pessoa */
let keys: EmployeeKey[] = [];
let logs: unknown[][] = [];
let repository: MemoryConversationRepository;
let records: MemoryRecordsRepository;
let stateStorage: MemoryStateStorage;

async function start() {
  app = await buildApp({
    logger: false,
    gerador,
    armazenamento: stateStorage,
    rmSource: observedRmSource(kind, (key) => void keys.push(key), source),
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

/** Esquece tudo o que estava na memória do processo */
async function restart() {
  await close();
  clearSessions();
  clearEmployeeControl();
  await start();
}

/** Sobe de novo com outras pessoas no cadastro */
async function usePeople(...people: SimulatedPerson[]) {
  source = new SimulatedRmSource(people);
  await restart();
}

const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api${url}`, payload });
const list = async (url: string) => (await app.inject({ method: 'GET', url: `/api${url}` })).json() as { perfilId: string }[];

async function send(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
  const response = await post('/chat', { perfilId, mensagem, sessaoId });
  expect(response.statusCode).toBe(200);
  return response.json() as ChatOutput;
}

async function identify(perfilId: string, verification = confirmacaoCerta(perfilId)): Promise<string> {
  const { sessaoId } = await send(perfilId, 'oi');
  expect(await send(perfilId, verification, sessaoId)).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
  return sessaoId;
}

beforeEach(async () => {
  clearSessions();
  clearEmployeeControl();
  clearRecords();
  resposta.mockClear();
  texto.mockClear();
  keys = [];
  logs = [];
  kind = 'simulated';
  source = new SimulatedRmSource();
  repository = new MemoryConversationRepository();
  records = new MemoryRecordsRepository(repository);
  stateStorage = new MemoryStateStorage();
  await start();
});

afterEach(async () => {
  vi.useRealTimers();
  await close();
});

describe('subida da API', () => {
  it('com simulated, não sobe sem a IDENTITY_SECRET; com none, sobe', async () => {
    const { IDENTITY_SECRET } = env;
    const options = { logger: false, armazenamento: new MemoryStateStorage() };
    try {
      for (const secret of [undefined, 'curta-ficticia']) {
        env.IDENTITY_SECRET = secret;
        await expect(buildApp({ ...options, rmSource: new SimulatedRmSource() })).rejects.toThrow('IDENTITY_SECRET');
      }
      const withoutRm = await buildApp({ ...options, rmSource: new NoRmSource() });
      await withoutRm.close();
    } finally {
      env.IDENTITY_SECRET = IDENTITY_SECRET;
    }
  });
});

describe('primeira mensagem', () => {
  it.each(['none', 'sqlserver', 'simulated'] as const)('com %s, a saudação não tem o nome', async (rmKind) => {
    kind = rmKind;
    await restart();
    for (const perfilId of ['ana', 'bruno', 'carla', 'diego']) {
      expect((await send(perfilId, 'oi')).respostas).toEqual([messages.askVerification]);
    }
    expect((await send('nao-cadastrado', 'oi')).respostas).toEqual([messages.unregistered]);
    expect(messages.askVerification).not.toMatch(/Ana|Bruno|Carla|Diego/);
  });

  it.each(['none', 'sqlserver'] as const)('com %s, vale a lista fictícia, sem consultar o RM', async (rmKind) => {
    kind = rmKind;
    await restart();
    const queries = [vi.spyOn(source, 'findRegistration'), vi.spyOn(source, 'findEmploymentLinks')];
    const sessaoId = await identify('bruno');
    expect(getSession(sessaoId)?.employeeId).toBe('bruno');
    for (const query of queries) expect(query).not.toHaveBeenCalled();
  });

  it('número fora do cadastro não chega à confirmação, e é procurado de novo na mensagem seguinte', async () => {
    const registration = vi.spyOn(source, 'findRegistration');
    const links = vi.spyOn(source, 'findEmploymentLinks');
    const { sessaoId } = await send('nao-cadastrado', 'oi');
    expect(await send('nao-cadastrado', '12/03/1990, 123', sessaoId)).toMatchObject({
      camada: 2,
      respostas: [messages.unregistered],
      estadoSessao: 'bloqueado',
    });
    expect(registration).toHaveBeenCalledTimes(2);
    expect(links).not.toHaveBeenCalled();
  });
});

describe('confirmação', () => {
  it.each([
    ['ana', 'Ana', '00101'],
    ['bruno', 'Bruno', '00102'],
    ['carla', 'Carla', '00103'],
    ['diego', 'Diego', '00208'],
  ])('%s: os dados pessoais usam a coligada e a chapa da identificação', async (perfilId, name, employeeNumber) => {
    const { sessaoId } = await send(perfilId, 'oi');
    expect((await send(perfilId, confirmacaoCerta(perfilId), sessaoId)).respostas).toEqual([messages.verified(name)]);
    const output = await send(perfilId, VACATION, sessaoId);
    expect(output.camada).toBe(4);
    // Diego se identifica normalmente e só depois encontra o RM fora do ar
    if (perfilId === 'diego') expect(output.respostas).toEqual([messages.vacation.unavailable]);
    expect(keys).toEqual([{ companyCode: 99, employeeNumber }]);
  });

  it('a chapa vem do cadastro, e não do perfil: outra pessoa com o celular do Bruno', async () => {
    const person = simulatedPerson();
    await usePeople(person);
    const sessaoId = await identify('bruno', verificationOf(person));
    await send('bruno', VACATION, sessaoId);
    expect(keys).toEqual([{ companyCode: 99, employeeNumber: '00901' }]);
    expect((await send('bruno', 'oi', sessaoId)).respostas).toEqual([messages.greeting('Marina')]);
  });

  it('3 tentativas erradas bloqueiam em todas as sessões, até o prazo ou a liberação', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { sessaoId } = await send('bruno', 'oi');
    const attempts: string[] = [];
    for (let i = 0; i < 3; i++) attempts.push(...(await send('bruno', WRONG, sessaoId)).respostas);
    expect(attempts).toEqual([messages.verificationFailed(2), messages.verificationFailed(1), messages.locked]);
    // Os dados certos não valem durante o bloqueio, nem em outra sessão
    expect((await send('bruno', confirmacaoCerta('bruno'), sessaoId)).estadoSessao).toBe('bloqueado');
    expect((await send('bruno', 'oi')).respostas).toEqual([messages.locked]);
    // O painel vê o id do perfil, e não o identificador gravado
    expect(await list('/alertas')).toEqual([
      expect.objectContaining({ perfilId: 'bruno', tipo: 'identificacao', trecho: NOT_STORED_TEXT }),
    ]);

    vi.setSystemTime(Date.now() + env.BLOQUEIO_MINUTOS * 60 * 1000);
    expect((await send('bruno', 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
    for (let i = 0; i < 3; i++) await send('bruno', WRONG, sessaoId);
    expect((await post('/chat/desbloquear', { perfilId: 'bruno' })).json()).toEqual({ perfilId: 'bruno', estavaBloqueado: true });
    expect((await send('bruno', 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
    expect((await send('bruno', confirmacaoCerta('bruno'), sessaoId)).estadoSessao).toBe('identificado');
  });

  it('o bloqueio continua depois de reiniciar', async () => {
    const { sessaoId } = await send('bruno', 'oi');
    for (let i = 0; i < 3; i++) await send('bruno', WRONG, sessaoId);
    await restart();
    expect((await send('bruno', 'oi')).respostas).toEqual([messages.locked]);
  });

  it('data que não existe conta como tentativa, sem consultar o RM', async () => {
    const links = vi.spyOn(source, 'findEmploymentLinks');
    const { sessaoId } = await send('bruno', 'oi');
    expect((await send('bruno', '31/02/1990, 123', sessaoId)).respostas).toEqual([messages.verificationFailed(2)]);
    expect(links).not.toHaveBeenCalled();
  });

  it('a dúvida escrita antes é respondida depois da confirmação, e não conta como tentativa', async () => {
    const { sessaoId } = await send('bruno', VALE);
    expect((await send('bruno', VALE, sessaoId)).respostas).toEqual([messages.verificationReminder]);
    const output = await send('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(output.camada).toBe(6);
    expect(output.respostas).toHaveLength(1);
    expect(output.respostas[0]).toMatch(/^Obrigado, Bruno! Dados confirmados\. /);
    expect(ids(output)).toEqual(['va-valor']);
  });
});

describe('RM fora do ar', () => {
  it('no primeiro contato, avisa, guarda a dúvida e confere de novo na mensagem seguinte', async () => {
    const registration = vi.spyOn(source, 'findRegistration').mockResolvedValue(OFFLINE);
    const { sessaoId, respostas } = await send('bruno', VALE);
    expect(respostas).toEqual([messages.registrationUnavailable]);
    registration.mockRestore();
    expect((await send('bruno', 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
    expect(ids(await send('bruno', confirmacaoCerta('bruno'), sessaoId))).toEqual(['va-valor']);
  });

  it('na confirmação, avisa e não conta como tentativa', async () => {
    const { sessaoId } = await send('bruno', 'oi');
    const links = vi.spyOn(source, 'findEmploymentLinks').mockResolvedValue(OFFLINE);
    for (let i = 0; i < 4; i++) {
      expect(await send('bruno', confirmacaoCerta('bruno'), sessaoId)).toMatchObject({
        respostas: [messages.registrationUnavailable],
        estadoSessao: 'aguardando-confirmacao',
      });
    }
    links.mockRestore();
    expect((await send('bruno', WRONG, sessaoId)).respostas).toEqual([messages.verificationFailed(2)]);
    expect((await send('bruno', confirmacaoCerta('bruno'), sessaoId)).estadoSessao).toBe('identificado');
  });
});

describe('validade e reinício', () => {
  it('vale 24 horas, mesmo com a sessão fora da memória; depois, pede de novo sem perder a conversa', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const sessaoId = await identify('ana');
    const verifiedAt = identityOf(sessaoId)!.verifiedAt.getTime();
    await send('ana', VALE, sessaoId);

    vi.setSystemTime(verifiedAt + 24 * HOUR - 1);
    expect(await send('ana', VACATION, sessaoId)).toMatchObject({ sessaoId, camada: 4, estadoSessao: 'identificado' });
    expect(keys).toHaveLength(1);

    vi.setSystemTime(verifiedAt + 24 * HOUR);
    expect((await send('ana', VACATION, sessaoId)).respostas).toEqual([messages.askVerification]);
    expect(keys).toHaveLength(1);
    const output = await send('ana', confirmacaoCerta('ana'), sessaoId);
    expect(output).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
    expect(output.respostas[0]).toMatch(/^Obrigado, Ana! Dados confirmados\.\n\nEstas são as suas férias:/);
    expect(keys).toHaveLength(2);
    expect(getSession(sessaoId)?.history.map(({ question }) => question)).toContain(VALE);
    // Guardado para a confirmação recente que a etapa 7.7 vai exigir
    expect(identityOf(sessaoId)!.verifiedAt.getTime()).toBe(verifiedAt + 24 * HOUR);
  });

  it('depois de reiniciar, pede a confirmação e continua a mesma conversa', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    await restart();
    expect((await send('bruno', VACATION, sessaoId)).respostas).toEqual([messages.askVerification]);
    expect(keys).toEqual([]);
    expect(await send('bruno', confirmacaoCerta('bruno'), sessaoId)).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
    expect(keys).toEqual([{ companyCode: 99, employeeNumber: '00102' }]);
    expect((await memoryFor(sessaoId).turns()).map(({ question }) => question)).toEqual([VALE]);
  });

  it('quem estava com o atendente volta para ele depois de confirmar', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', 'atendente', sessaoId);
    await restart();
    expect((await send('bruno', 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
    expect((await send('bruno', confirmacaoCerta('bruno'), sessaoId)).estadoSessao).toBe('com-atendente');
  });
});

describe('situação do vínculo', () => {
  it.each([
    ['desligado', 'D', 'N'],
    ['prestador desligado', 'D', 'O'],
    ['U com outro tipo', 'U', 'N'],
  ])('%s não é encontrado', async (_name, statusCode, contractCode) => {
    await usePeople(simulatedPerson({ links: [simulatedLink({ statusCode, contractCode })] }));
    expect((await send('bruno', 'oi')).respostas).toEqual([messages.unregistered]);
  });

  it('transferido: vale só o vínculo ativo', async () => {
    const links = [simulatedLink({ employeeNumber: '00801', statusCode: 'U' }), simulatedLink()];
    await usePeople(simulatedPerson({ links }));
    await send('bruno', VACATION, await identify('bruno', verificationOf(simulatedPerson())));
    expect(keys).toEqual([{ companyCode: 99, employeeNumber: '00901' }]);
  });

  it('prestador avulso é PJ e recebe a regra de PJ', async () => {
    const link = simulatedLink({ statusCode: 'U', contractCode: 'O', jobTitle: 'COORDENADORA DE OBRAS' });
    await usePeople(simulatedPerson({ links: [link] }));
    const sessaoId = await identify('bruno', verificationOf(simulatedPerson()));
    expect(ids(await send('bruno', HEALTH_PLAN, sessaoId))).toEqual(['ps-nqc3']);
  });
});

describe('perfil incompleto', () => {
  it.each([HEALTH_PLAN, 'quanto custa o plano de saúde', 'e o meu convênio?'])(
    'sem o nível, "%s" não recebe regra nenhuma, sem Claude, dúvida nem transbordo',
    async (question) => {
      await usePeople(simulatedPerson({ links: [simulatedLink({ jobTitle: 'PORTEIRO' })] }));
      const sessaoId = await identify('bruno', verificationOf(simulatedPerson()));
      for (let i = 0; i < 3; i++) {
        const output = await send('bruno', question, sessaoId);
        expect(output).toMatchObject({ respostas: [messages.unknownRule('Marina')], transbordo: false, llmUsada: false });
        expect(output.itensUsados ?? []).toEqual([]);
      }
      expect(await list('/lacunas')).toEqual([]);
      expect(sentToClaude()).toBe('[]');
    },
  );

  it('sem o nível, o que não depende dele continua respondido', async () => {
    await usePeople(simulatedPerson({ links: [simulatedLink({ jobTitle: 'PORTEIRO' })] }));
    const sessaoId = await identify('bruno', verificationOf(simulatedPerson()));
    expect(ids(await send('bruno', VALE, sessaoId))).toEqual(['va-valor']);
    expect((await send('bruno', UNANSWERED, sessaoId)).respostas).toEqual([messages.noInformation('Marina')]);
  });

  it('sem o contrato, nem o vale é respondido', async () => {
    await usePeople(simulatedPerson({ links: [simulatedLink({ contractCode: 'Z' })] }));
    const sessaoId = await identify('bruno', verificationOf(simulatedPerson()));
    expect((await send('bruno', VALE, sessaoId)).respostas).toEqual([messages.unknownRule('Marina')]);
  });
});

// Casos que não apareceram no RM de teste: só proteção
describe('mais de um vínculo ou mais de uma pessoa', () => {
  it('dois vínculos da mesma pessoa: nenhum dado é consultado, e só vale o que é igual nos dois', async () => {
    const links = [simulatedLink(), simulatedLink({ employeeNumber: '00902', jobTitle: 'GERENTE DE TESTE' })];
    await usePeople(simulatedPerson({ links }));
    const sessaoId = await identify('bruno', verificationOf(simulatedPerson()));
    for (const question of [VACATION, 'qual é o meu salário?', 'quanto eu recebi de 13º?', 'quanto é o meu vale alimentação?']) {
      expect((await send('bruno', question, sessaoId)).respostas).toEqual([messages.severalEmploymentLinks('Marina')]);
    }
    expect(keys).toEqual([]);
    expect(ids(await send('bruno', VALE, sessaoId))).toEqual(['va-valor']);
    expect((await send('bruno', HEALTH_PLAN, sessaoId)).respostas).toEqual([messages.unknownRule('Marina')]);
  });

  it('duas pessoas com os mesmos dados: não identifica, não conta tentativa e oferece o atendente', async () => {
    await usePeople(simulatedPerson(), simulatedPerson({ personCode: 9902, name: 'OUTRA FICTICIA' }));
    const verification = verificationOf(simulatedPerson());
    const { sessaoId } = await send('bruno', 'oi');
    // Antes disso, "atendente" não pula a confirmação
    expect((await send('bruno', 'atendente', sessaoId)).respostas).toEqual([messages.verificationReminder]);
    for (let i = 0; i < 4; i++) {
      expect(await send('bruno', verification, sessaoId)).toMatchObject({
        respostas: [messages.ambiguousIdentity],
        estadoSessao: 'aguardando-confirmacao',
      });
    }
    expect(await send('bruno', 'atendente', sessaoId)).toMatchObject({
      respostas: [messages.handoff()],
      transbordo: true,
      estadoSessao: 'com-atendente',
    });
    expect(await send('bruno', VACATION, sessaoId)).toMatchObject({ camada: 3, respostas: [] });
    // O fim do atendimento não vale como confirmação
    const closed = await post('/chat/atendente', { sessaoId, acao: 'encerrar' });
    expect(closed.json()).toMatchObject({ estadoSessao: 'aguardando-confirmacao' });
    expect((await send('bruno', VACATION, sessaoId)).respostas).toEqual([messages.verificationReminder]);
    expect(keys).toEqual([]);
  });

  it('outra pessoa no mesmo celular começa outra conversa, sem ver nada da anterior', async () => {
    const other = simulatedPerson({
      personCode: 9903,
      name: 'TELMA FICTICIA',
      birthDate: '11/11/1979',
      cpfPrefix: '321',
      links: [simulatedLink({ employeeNumber: '00903' })],
    });
    await usePeople(simulatedPerson(), other);
    const previousId = await identify('bruno', verificationOf(simulatedPerson()));
    await send('bruno', VALE, previousId);
    await restart();

    await send('bruno', VACATION, previousId);
    const output = await send('bruno', verificationOf(other), previousId);
    expect(output.estadoSessao).toBe('identificado');
    expect(output.sessaoId).not.toBe(previousId);
    expect(output.respostas[0]).toMatch(/^Obrigado, Telma!/);
    expect(keys).toEqual([{ companyCode: 99, employeeNumber: '00903' }]);
    expect(getSession(previousId)).toBeUndefined();
    expect(getSession(output.sessaoId)?.history).toHaveLength(1);
    expect(await memoryFor(output.sessaoId).turns()).toEqual([]);
    await close();
    expect(repository.conversations.get(previousId)?.status).toBe('closed');
    expect(repository.messagesOf(output.sessaoId).map(({ text }) => text)).not.toContain(VALE);
  });
});

describe('privacidade', () => {
  /** Telefone, chapa, nascimento e dígitos do CPF dos perfis, em qualquer formato em que poderiam sair */
  const IDENTITY_DATA = [
    /(?<!\w)(55)?(62)?90000-?000\d/,
    /(?<![\w-])00(10[1-4]|208)(?![\w-])/,
    /14\/02|12\/03|05\/09|30\/07|1992-02-14|1990-03-12|1985-09-05|2003-07-30/,
    /(?<![\w.-])(381|123|547|902)(?![\w-])/,
  ];
  const SURNAMES = /\b(Souza|Lima|Mendes|Rocha)\b/i;
  const NAMES = /\b(Ana|Bruno|Carla|Diego)\b/i;
  const expectNone = (content: unknown, patterns: RegExp[]) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    for (const pattern of patterns) expect(text).not.toMatch(pattern);
  };

  it('banco, estado salvo e logs não têm telefone, chapa, CPF, nascimento nem nome', async () => {
    for (const { id, name, wrong } of [
      { id: 'ana', name: 'Ana Souza', wrong: false },
      { id: 'bruno', name: 'BRUNO', wrong: true },
      { id: 'carla', name: 'carla mendes', wrong: false },
      { id: 'diego', name: 'Diego Rocha', wrong: false },
    ]) {
      const { sessaoId } = await send(id, 'oi');
      if (wrong) await send(id, WRONG, sessaoId);
      await send(id, confirmacaoCerta(id), sessaoId);
      await send(id, 'oi', sessaoId);
      await send(id, VALE, sessaoId);
      await send(id, VACATION, sessaoId);
      await send(id, `aqui é ${name}, como funciona a PLR?`, sessaoId);
      await send(id, `sou ${name}, ${confirmacaoCerta(id)}, meu celular é 62 90000-0001`, sessaoId);
      await send(id, 'atendente', sessaoId);
      await post('/chat/atendente', { sessaoId, acao: 'responder', mensagem: `Olá, ${name}! Vou verificar.` });
    }
    await send('nao-cadastrado', 'oi');
    // As rotas mostram o id do perfil de demonstração
    const profileIds = new Set((await list('/lacunas')).map(({ perfilId }) => perfilId));
    expect(profileIds).toEqual(new Set(['ana', 'bruno', 'carla', 'diego']));
    await close();

    const stored = [
      [...repository.conversations.values()], repository.messages, repository.gaps, repository.alerts,
      [...records.attempts.values()], await stateStorage.load(),
    ];
    expectNone(stored, [...IDENTITY_DATA, SURNAMES, NAMES]);
    // Confere antes que havia o que procurar
    expect(JSON.stringify(repository.messages)).toContain(NAME_MARK);
    expect(JSON.stringify(repository.gaps)).toContain(NAME_MARK);
    for (const { employeeId } of [...repository.conversations.values(), ...repository.gaps]) {
      expect(employeeId).toMatch(/^[0-9a-f]{64}$/);
    }
    const text = JSON.stringify(logs);
    for (const line of ['mensagem do chat', '"subject":"registration"', '"subject":"identity"']) expect(text).toContain(line);
    expectNone(text, [...IDENTITY_DATA, SURNAMES, NAMES]);
  });

  it('ao Claude só vai o primeiro nome, nunca os outros dados do cadastro', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', VALE, sessaoId);
    await send('bruno', TO_CLAUDE, sessaoId);
    await send('bruno', 'perdi meu cartão do vale', sessaoId);
    await send('bruno', 'e quanto custa isso?', sessaoId);
    // Passa da janela da memória: as trocas mais antigas viram resumo
    for (let i = 0; i < 6; i++) await send('bruno', VALE, sessaoId);
    expect(resposta).toHaveBeenCalled();
    expect(texto.mock.calls.length).toBeGreaterThan(1);
    const sent = sentToClaude();
    expect(sent).toContain('Primeiro nome: Bruno');
    expect(sent).not.toContain('ANALISTA DE SISTEMAS');
    // Na conversa que vai com a pergunta, o primeiro nome volta ao lugar da marca. O resumo pode levar a marca
    expect(JSON.stringify(resposta.mock.calls.map(([call]) => call.map(({ content }) => content)))).not.toContain(NAME_MARK);
    expectNone(sent, [...IDENTITY_DATA, SURNAMES]);
  });

  it('a mensagem do atendente fica sem o nome; sem a identificação em memória, não é gravada', async () => {
    const sessaoId = await identify('bruno');
    await send('bruno', 'atendente', sessaoId);
    const answer = () => post('/chat/atendente', { sessaoId, acao: 'responder', mensagem: 'Bruno Lima, vou verificar.' });
    expect((await answer()).json().mensagem.texto).toBe('Bruno Lima, vou verificar.');
    await restart();
    expect((await answer()).statusCode).toBe(200);
    await close();
    const fromAgent = repository.messagesOf(sessaoId).filter(({ author }) => author === 'human_agent');
    expect(fromAgent.map(({ text }) => text)).toEqual([`${NAME_MARK}, vou verificar.`, NOT_STORED_TEXT]);
  });

  it('todos os perfis simulados têm os dados procurados acima', () => {
    expect(SIMULATED_PEOPLE.map(({ links }) => links[0]?.employeeNumber)).toEqual(['00101', '00102', '00103', '00208']);
  });
});
