import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/env.js';
import { identityOf } from '../../src/pipeline/identities.js';
import { messages } from '../../src/pipeline/messages.js';
import { listAlerts, listGaps } from '../../src/pipeline/records.js';
import { getSession } from '../../src/pipeline/sessions.js';
import { confirmacaoCerta, ids } from '../helpers/app.js';
import { createRmChat } from '../helpers/rm-chat.js';
import { simulatedLink, simulatedPerson, verificationOf } from '../helpers/rm-people.js';

// Confirmação recente para os dados ligados ao salário, com relógio falso

const MINUTE = 60 * 1000;
const LIMIT = 30 * MINUTE;
const SALARY = 'qual é o meu salário?';
const VALE = 'qual o valor do vale?';
const ALL = 'quais são os meus benefícios?';
const ATTENDANCE = 'recebi assiduidade?';
const WRONG = '01/01/2000, 999';
const ANA = confirmacaoCerta('ana');
const ASKS_AGAIN = [messages.recentVerification('Ana')];

const chat = createRmChat();
const { send, identify } = chat;
const advance = (ms: number) => void vi.setSystemTime(Date.now() + ms);

/** A Ana identificada, com a confirmação já fora do prazo curto */
async function identifyLongAgo(): Promise<string> {
  const sessaoId = await identify('ana');
  advance(LIMIT + 1);
  return sessaoId;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

describe('prazo dos dados ligados ao salário', () => {
  it('o texto do pedido', () => {
    expect(ASKS_AGAIN).toEqual([
      'Ana, para mostrar dados do seu salário, preciso confirmar de novo que é você. Envie a sua data de nascimento e os 3 primeiros dígitos do seu CPF.',
    ]);
  });

  it.each([
    [SALARY, 'R$ 2.134,50'],
    ['quanto eu recebi no último pagamento?', 'R$ 2.073,30'],
    ['quanto desconta de INSS do meu salário?', 'R$ 187,00'],
    ['qual é o valor do meu imposto de renda?', 'não houve desconto'],
    ['qual é o valor do meu FGTS mensal?', 'R$ 170,76'],
    ['em qual banco eu recebo?', 'Banco Fictício'],
    [ATTENDANCE, 'R$ 213,45'],
    ['quanto eu recebi de 13º?', 'R$ 1.067,25'],
  ])('"%s": responde até os 30 minutos; depois, só com outra confirmação', async (question, expected) => {
    const sessaoId = await identify('ana');
    advance(LIMIT);
    expect((await send('ana', question, sessaoId)).respostas[0]).toContain(expected);
    expect(chat.keys).toHaveLength(1);

    advance(1);
    const held = await send('ana', question, sessaoId);
    expect(held).toMatchObject({ camada: 4, respostas: ASKS_AGAIN, estadoSessao: 'identificado', llmUsada: false });
    expect(chat.keys).toHaveLength(1);

    const { respostas } = await send('ana', ANA, sessaoId);
    expect(respostas).toHaveLength(1);
    expect(respostas[0]).toMatch(/^Obrigado, Ana! Dados confirmados\.\n\n/);
    expect(respostas[0]).toContain(expected);
    expect(chat.keys).toHaveLength(2);

    // A confirmação nova começou o prazo de novo
    advance(LIMIT);
    expect((await send('ana', question, sessaoId)).respostas[0]).toContain(expected);
    expect([listGaps(), listAlerts()]).toEqual([[], []]);
    expect(chat.sentToClaude()).toBe('[]');
  });

  it.each([
    'quantos dias de férias eu tenho?',
    'quanto é o meu vale alimentação?',
    'quanto é o meu vale refeição?',
    'quanto desconta do meu vale transporte?',
    'quanto desconta do meu plano odontológico?',
    'eu tenho seguro de vida?',
    'há quanto tempo eu trabalho aqui?',
    'quando cai o meu salário?',
  ])('"%s" segue só com as 24 horas', async (question) => {
    const sessaoId = await identifyLongAgo();
    const output = await send('ana', question, sessaoId);
    expect(output.camada).toBe(4);
    expect(output.respostas).not.toEqual(ASKS_AGAIN);
    expect(chat.keys).toHaveLength(1);
  });

  it('a confirmação nova renova também as 24 horas', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    await send('ana', ANA, sessaoId);
    expect(identityOf(sessaoId)?.verifiedAt.getTime()).toBe(Date.now());
  });

  it('o prazo vem da variável de ambiente', async () => {
    const { RM_SALARY_VERIFICATION_TTL_MINUTES } = env;
    try {
      env.RM_SALARY_VERIFICATION_TTL_MINUTES = 1;
      const sessaoId = await identify('ana');
      advance(MINUTE + 1);
      expect((await send('ana', SALARY, sessaoId)).respostas).toEqual(ASKS_AGAIN);
    } finally {
      env.RM_SALARY_VERIFICATION_TTL_MINUTES = RM_SALARY_VERIFICATION_TTL_MINUTES;
    }
  });

  it('com none, nada muda', async () => {
    await chat.restart('none');
    const sessaoId = await identifyLongAgo();
    expect((await send('ana', SALARY, sessaoId)).respostas).toEqual([messages.personalData('Ana')]);
  });
});

describe('pergunta guardada', () => {
  it('continuação curta: "e o INSS?" é respondida depois da confirmação', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', 'quanto é o meu vale alimentação?', sessaoId);
    expect((await send('ana', 'e o INSS?', sessaoId)).respostas).toEqual(ASKS_AGAIN);
    expect((await send('ana', ANA, sessaoId)).respostas[0]).toContain('R$ 187,00');
  });

  it('3 tentativas erradas bloqueiam, e a pergunta não volta sozinha', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    const attempts: string[] = [];
    for (let i = 0; i < 3; i++) attempts.push(...(await send('ana', WRONG, sessaoId)).respostas);
    expect(attempts).toEqual([messages.verificationFailed(2), messages.verificationFailed(1), messages.locked]);
    expect(await send('ana', ANA, sessaoId)).toMatchObject({ respostas: [messages.locked], estadoSessao: 'bloqueado' });
    expect(listAlerts().map(({ tipo }) => tipo)).toEqual(['identificacao']);

    advance(env.BLOQUEIO_MINUTOS * MINUTE);
    expect((await send('ana', 'oi', sessaoId)).respostas).toEqual([messages.askVerification]);
    expect((await send('ana', ANA, sessaoId)).respostas).toEqual([messages.verified('Ana')]);
    expect(chat.keys).toEqual([]);
  });

  it('uma tentativa errada não perde a pergunta', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    expect((await send('ana', WRONG, sessaoId)).respostas).toEqual([messages.verificationFailed(2)]);
    expect((await send('ana', ANA, sessaoId)).respostas[0]).toContain('R$ 2.134,50');
  });

  it('RM fora do ar não conta como tentativa nem perde a pergunta', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    const links = vi
      .spyOn(chat.source, 'findEmploymentLinks')
      .mockResolvedValue({ status: 'unavailable', reason: 'connection-failed' });
    for (let i = 0; i < 4; i++) {
      expect((await send('ana', ANA, sessaoId)).respostas).toEqual([messages.registrationUnavailable]);
    }
    links.mockRestore();
    expect((await send('ana', WRONG, sessaoId)).respostas).toEqual([messages.verificationFailed(2)]);
    expect((await send('ana', ANA, sessaoId)).respostas[0]).toContain('R$ 2.134,50');
  });

  it('outra pessoa confirma: conversa nova, sem a pergunta da anterior', async () => {
    const other = simulatedPerson({
      personCode: 9903,
      name: 'TELMA FICTICIA',
      birthDate: '11/11/1979',
      cpfPrefix: '321',
      links: [simulatedLink({ employeeNumber: '00903' })],
    });
    await chat.usePeople(simulatedPerson(), other);
    const previousId = await identify('bruno', verificationOf(simulatedPerson()));
    advance(LIMIT + 1);
    expect((await send('bruno', SALARY, previousId)).respostas).toEqual([messages.recentVerification('Marina')]);
    const output = await send('bruno', verificationOf(other), previousId);
    expect(output.respostas).toEqual([messages.verified('Telma')]);
    expect(output.sessaoId).not.toBe(previousId);
    expect(getSession(previousId)).toBeUndefined();
    expect(getSession(output.sessaoId)?.heldQuestion).toBeUndefined();
    expect(chat.keys).toEqual([]);
  });

  it('com o atendente, deixa de esperar', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    expect((await send('ana', 'atendente', sessaoId)).transbordo).toBe(true);
    expect(getSession(sessaoId)?.heldQuestion).toBeUndefined();
  });
});

describe('mudança de assunto', () => {
  it('atende o assunto novo; a data completa com os 3 dígitos ainda responde a pergunta', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    expect(ids(await send('ana', VALE, sessaoId))).toEqual(['va-valor']);
    // Depois de outro assunto, só os dígitos não são uma confirmação
    const digits = ANA.split(', ')[1];
    expect((await send('ana', digits, sessaoId)).respostas).toEqual([messages.alreadyVerified]);
    expect((await send('ana', ANA, sessaoId)).respostas[0]).toContain('R$ 2.134,50');
  });

  it('data dentro de uma pergunta não é uma tentativa', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    expect((await send('ana', 'Entrei em 10/12, quanto recebo de vale?', sessaoId)).camada).not.toBe(2);
    // As 3 tentativas continuam
    await send('ana', SALARY, sessaoId);
    expect((await send('ana', WRONG, sessaoId)).respostas).toEqual([messages.verificationFailed(2)]);
  });
});

describe('lista de todos os benefícios', () => {
  it('fora do prazo, sai sem a assiduidade e diz como ver', async () => {
    const sessaoId = await identify('ana');
    expect((await send('ana', ALL, sessaoId)).respostas[0]).toContain('- Assiduidade: R$ 213,45');
    advance(LIMIT + 1);
    const [reply] = (await send('ana', ALL, sessaoId)).respostas;
    expect(reply).toContain('- Vale alimentação (mercado): R$ 1.222,00');
    expect(reply).toContain('Para ver a assiduidade, pergunte: "recebi assiduidade?"');
    expect(reply).not.toMatch(/Assiduidade:|213,45/);
    expect((await send('ana', ATTENDANCE, sessaoId)).respostas).toEqual(ASKS_AGAIN);
  });
});

describe('gravação', () => {
  it('a pergunta fica uma vez só, sem os dados da confirmação nem o valor', async () => {
    const sessaoId = await identifyLongAgo();
    await send('ana', SALARY, sessaoId);
    await send('ana', ANA, sessaoId);
    await chat.close();
    const texts = chat.repository.messagesOf(sessaoId).map(({ text }) => text);
    expect(texts.filter((text) => text === SALARY)).toHaveLength(1);
    expect(texts).toContain(messages.recentVerification('[NOME]'));
    expect(texts.at(-1)).toBe(`Obrigado, [NOME]! Dados confirmados. ${messages.payment.stored}`);
    const stored = JSON.stringify([texts, [...chat.repository.conversations.values()]]);
    expect(stored).not.toMatch(/14\/02|(?<![\w.-])381(?![\w-])|R\$ 2\.134/);
  });
});
