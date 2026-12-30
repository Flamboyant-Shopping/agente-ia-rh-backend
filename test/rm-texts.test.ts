import { describe, expect, it } from 'vitest';
import type { RequestedBenefits } from '../src/pipeline/benefit-question.js';
import { messages } from '../src/pipeline/messages.js';
import { toBenefitReply } from '../src/rm/benefit-reply.js';
import { runRmCheck } from '../src/rm/rm-check.js';
import { SIMULATED_REGISTRATIONS, SimulatedRmSource } from '../src/rm/simulated-source.js';

// Vale alimentação, vale refeição e vale transporte são três benefícios: as frases do RM sempre dizem qual

const UNNAMED_VALE = /\bvales?\b(?! (alimentação|refeição|transporte))/i;

const ASKED: RequestedBenefits[] = [
  'all',
  ['food'], ['meal'], ['transport'], ['dental'], ['attendance'], ['life-insurance'],
  ['food', 'meal'], ['food', 'transport'], ['meal', 'transport'], ['food', 'meal', 'transport'],
];

/**
 * Todos os textos de um grupo de messages.ts, inclusive os que forem criados depois. O primeiro argumento é uma lista de
 * benefícios: a de um só também serve onde o texto espera um benefício
 */
const textsOf = (group: object): string[] =>
  Object.values(group).flatMap((text: string | ((...args: unknown[]) => string)) =>
    typeof text === 'string' ? [text] : ASKED.map((benefits) => text(benefits, ['meal'], 'novembro de 2026')),
  );

describe('nomes dos benefícios nas frases do RM', () => {
  it('a conferência reconhece "vale" sem dizer qual', () => {
    for (const text of ['este é o seu vale na folha', 'Vale: R$ 1,00', 'os seus vales']) expect(text).toMatch(UNNAMED_VALE);
    for (const text of ['o seu vale alimentação', 'Vale refeição (restaurante)', 'vale transporte', 'equivalente']) {
      expect(text).not.toMatch(UNNAMED_VALE);
    }
  });

  it('nenhum texto das férias, dos benefícios, do pagamento e da condução da conversa usa só "vale"', () => {
    const { vacation, payment, vacationBooking, talkOrAsk, notUnderstood, notUnderstoodOffer } = messages;
    const { registrationUnavailable, ambiguousIdentity, severalEmploymentLinks } = messages;
    const { recentVerification, otherPersonData, repeatedOtherPersonRequests } = messages;
    const identification = {
      registrationUnavailable, ambiguousIdentity, severalEmploymentLinks,
      recentVerification, otherPersonData, repeatedOtherPersonRequests,
    };
    // A única exceção, que pergunta justamente qual vale
    const { whichAllowance, ...benefits } = messages.benefits;
    expect(whichAllowance('Ana')).toBe('Ana, qual vale você quer consultar: alimentação, refeição ou transporte?');
    const conversation = { vacationBooking, talkOrAsk, notUnderstood, notUnderstoodOffer };
    const texts = [vacation, benefits, payment, conversation, identification].flatMap(textsOf);
    expect(texts.join('\n')).toContain('vale alimentação nem vale refeição');
    for (const text of texts) expect(text).not.toMatch(UNNAMED_VALE);
  });

  it('nenhuma resposta de benefícios usa só "vale", em nenhuma situação', () => {
    for (const { benefits } of SIMULATED_REGISTRATIONS) {
      for (const asked of ASKED) expect(toBenefitReply(benefits, asked, 'Ana').text).not.toMatch(UNNAMED_VALE);
    }
  });

  it('nenhuma linha do rm:check usa só "vale"', async () => {
    const lines: string[] = [];
    const print = (line: string) => void lines.push(line);
    await runRmCheck(['x'], new SimulatedRmSource(), print);
    for (const { employeeNumber } of SIMULATED_REGISTRATIONS) {
      for (const subject of ['vacation', 'benefits', 'payment', 'thirteenth-salary']) {
        await runRmCheck(['99', employeeNumber, subject], new SimulatedRmSource(), print);
      }
    }
    expect(lines.join('\n')).toContain('Vale refeição (restaurante)');
    for (const line of lines) expect(line).not.toMatch(UNNAMED_VALE);
  });
});
