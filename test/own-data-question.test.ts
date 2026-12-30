import { describe, expect, it } from 'vitest';
import { normalizeText } from '../src/pipeline/normalize.js';
import { findOwnDataFollowUp, findOwnDataQuestion, type OwnDataQuestion } from '../src/pipeline/own-data-question.js';
import { acceptsOffer } from '../src/pipeline/pending-questions.js';

const followUpOf = (message: string) => findOwnDataFollowUp(normalizeText(message));
const withoutAccents = (message: string) => message.normalize('NFD').replace(/\p{M}/gu, '');

const FOLLOW_UPS: [string, OwnDataQuestion][] = [
  ['E refeição?', { subject: 'benefits', question: ['meal'] }],
  ['e o de alimentação?', { subject: 'benefits', question: ['food'] }],
  ['E alimentação separado de refeição?', { subject: 'benefits', question: ['food', 'meal'] }],
  ['e o transporte?', { subject: 'benefits', question: ['transport'] }],
  ['e o transprte?', { subject: 'benefits', question: ['transport'] }],
  ['e o meu VT, por favor?', { subject: 'benefits', question: ['transport'] }],
  ['e o odontológico?', { subject: 'benefits', question: ['dental'] }],
  ['e o plano odontológico?', { subject: 'benefits', question: ['dental'] }],
  ['e a assiduidade?', { subject: 'benefits', question: ['attendance'] }],
  ['e o seguro de vida?', { subject: 'benefits', question: ['life-insurance'] }],
  ['e o vale?', { subject: 'benefits', question: 'which-allowance' }],
  ['e o INSS?', { subject: 'payment', question: 'inss' }],
  ['e o imposto de renda?', { subject: 'payment', question: 'income-tax' }],
  ['e o FGTS?', { subject: 'payment', question: 'fgts' }],
  ['e o líquido?', { subject: 'payment', question: 'last-payment' }],
  ['e o líquido do meu salário?', { subject: 'payment', question: 'last-payment' }],
  ['e o salário?', { subject: 'payment', question: 'salary' }],
  ['e o 13º?', { subject: 'payment', question: 'thirteenth-salary' }],
  ['e o 13º salário?', { subject: 'payment', question: 'thirteenth-salary' }],
  ['e o décimo terceiro?', { subject: 'payment', question: 'thirteenth-salary' }],
  ['e as férias?', { subject: 'vacation' }],
];

describe('continuação de uma resposta com os dados do RM', () => {
  it.each(FOLLOW_UPS)('"%s", com e sem acento', (message, expected) => {
    expect(followUpOf(message)).toEqual(expected);
    expect(followUpOf(withoutAccents(message))).toEqual(expected);
  });

  it.each([
    // Outra pessoa
    'e o do João?',
    'e o dele?',
    'e o salário do João?',
    'e a refeição da Maria?',
    'e o do meu gestor?',
    // Regra geral e outros assuntos
    'e quando vence?',
    'e quando eu recebo?',
    'e quanto custa isso?',
    'e se eu faltar?',
    'e o plano?',
    'e o plano de saúde?',
    'e o cartão do vale?',
    'e o desconto?',
    'e a rescisão?',
    // Dois assuntos
    'e o salário e as férias?',
    'e o INSS e o FGTS?',
    // Sem o "e", não é uma continuação
    'refeição?',
    'transporte',
    'e',
    'é',
    '',
  ])('"%s" não é reconhecida', (message) => {
    expect(followUpOf(message)).toBeUndefined();
  });

  it('só vale logo depois de uma resposta com os dados da pessoa', () => {
    for (const previous of ['vacation', 'benefits', 'payment'] as const) {
      expect(findOwnDataQuestion('e refeicao', { previous })).toEqual({ subject: 'benefits', question: ['meal'] });
    }
    expect(findOwnDataQuestion('e refeicao', {})).toBeUndefined();
    // Depois de "qual vale?", só as respostas dela
    expect(findOwnDataQuestion('e o transporte', { previous: 'which-allowance' })).toEqual({
      subject: 'benefits',
      question: ['transport'],
    });
    expect(findOwnDataQuestion('e o inss', { previous: 'which-allowance' })).toBeUndefined();
  });
});

describe('só "vale"', () => {
  it('é uma pergunta quando foi escrita antes da identificação', () => {
    const question: OwnDataQuestion = { subject: 'benefits', question: 'which-allowance' };
    expect(findOwnDataQuestion('vale', { wasPending: true })).toEqual(question);
    expect(findOwnDataQuestion('vale', {})).toBeUndefined();
    // As outras respostas curtas, não
    expect(findOwnDataQuestion('transporte', { wasPending: true })).toBeUndefined();
  });
});

describe('aceitar a oferta', () => {
  it.each(['Sim', 'sim, por favor', 'quero', 'sim, quero saber', 'pode ser', 'claro!'])('"%s" aceita', (message) => {
    expect(acceptsOffer(normalizeText(message))).toBe(true);
  });

  it.each(['não', 'sim, mas qual o valor do vale?', 'quero marcar férias', 'obrigado', 'simples', ''])(
    '"%s" não aceita',
    (message) => {
      expect(acceptsOffer(normalizeText(message))).toBe(false);
    },
  );
});
