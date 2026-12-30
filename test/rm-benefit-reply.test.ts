import { describe, expect, it } from 'vitest';
import type { Benefit } from '../src/pipeline/benefit-question.js';
import { formatMoney, toBenefitReply } from '../src/rm/benefit-reply.js';
import type { PayrollBenefits, RecentPayroll, RmResult } from '../src/rm/rm-source.js';
import { SIMULATED_REGISTRATIONS } from '../src/rm/simulated-source.js';

const CLOSING = '\n\nPara confirmar ou tirar dúvidas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.';
const BENEFITS: Benefit[] = ['food', 'meal', 'transport', 'dental', 'attendance', 'life-insurance'];
const BOTH: Benefit[] = ['food', 'meal'];
const ALL: Benefit[] = ['food', 'meal', 'transport'];

const benefitsOf = (employeeNumber: string) =>
  SIMULATED_REGISTRATIONS.find((entry) => entry.employeeNumber === employeeNumber)!.benefits;
const reply = (employeeNumber: string, benefits: Benefit[]) => toBenefitReply(benefitsOf(employeeNumber), benefits, 'Ana');

/** Folha do Bruno, que tem os três vales, mudada por cada teste */
function changedPayroll(changes: Partial<RecentPayroll>): RmResult<PayrollBenefits> {
  const benefits = benefitsOf('00102');
  if (benefits.status !== 'ok' || benefits.data.payrollStatus !== 'recent') throw new Error('Dados simulados mudaram');
  return { status: 'ok', data: { ...benefits.data, ...changes } };
}

const FOOD_AND_MEAL =
  'Ana, estes são o seu vale alimentação e o seu vale refeição na folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 855,40\n- Vale refeição (restaurante): R$ 366,60\n- Total dos dois: R$ 1.222,00';
const TRANSPORT_LINES = '- Valor entregue: R$ 387,20\n- Desconto na folha: R$ 173,28';
const ONLY_FOOD = 'Ana, este é o seu vale alimentação na folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 1.222,00';

describe('resposta de benefícios', () => {
  it('valores no formato brasileiro, com espaço comum', () => {
    expect([1222, 855.4, 0.5, 12345.67].map(formatMoney)).toEqual(['R$ 1.222,00', 'R$ 855,40', 'R$ 0,50', 'R$ 12.345,67']);
  });

  it.each<[string, string, Benefit[], string]>([
    [
      'vale alimentação, com aviso do vale refeição',
      '00102',
      ['food'],
      'Ana, este é o seu vale alimentação na folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 855,40\n\nVocê também tem vale refeição. Para ver, pergunte: "quanto é o meu vale refeição?"',
    ],
    [
      'vale refeição, com aviso do vale alimentação',
      '00102',
      ['meal'],
      'Ana, este é o seu vale refeição na folha de novembro de 2026:\n- Vale refeição (restaurante): R$ 366,60\n\nVocê também tem vale alimentação. Para ver, pergunte: "quanto é o meu vale alimentação?"',
    ],
    ['vale alimentação, sem vale refeição na folha', '00101', ['food'], ONLY_FOOD],
    ['os dois, com o total', '00102', BOTH, FOOD_AND_MEAL],
    ['os dois, com um só na folha', '00101', BOTH, `${ONLY_FOOD}\nNessa folha, não aparece vale refeição.`],
    [
      'os três',
      '00102',
      ALL,
      `${FOOD_AND_MEAL}\n\nEste é o seu vale transporte na folha de novembro de 2026:\n${TRANSPORT_LINES}`,
    ],
    [
      'os três, com um só na folha',
      '00101',
      ALL,
      `${ONLY_FOOD}\nNessa folha, não aparece vale refeição nem vale transporte.`,
    ],
    [
      'vale transporte, sem aviso dos outros',
      '00102',
      ['transport'],
      `Ana, este é o seu vale transporte na folha de novembro de 2026:\n${TRANSPORT_LINES}`,
    ],
    [
      'odontológico com dependentes',
      '00102',
      ['dental'],
      'Ana, estes são os descontos do plano odontológico na folha de novembro de 2026:\n- Seu plano: R$ 87,65\n- Dependentes: R$ 175,30',
    ],
    [
      'odontológico só do titular',
      '00101',
      ['dental'],
      'Ana, estes são os descontos do plano odontológico na folha de novembro de 2026:\n- Seu plano: R$ 87,65',
    ],
    ['assiduidade', '00101', ['attendance'], 'Ana, você recebeu R$ 213,45 de assiduidade na folha de novembro de 2026.'],
    ['seguro de vida', '00101', ['life-insurance'], 'Ana, o seguro de vida consta na sua folha de novembro de 2026.'],
  ])('%s', (_name, employeeNumber, benefits, text) => {
    expect(reply(employeeNumber, benefits)).toEqual({ text: text + CLOSING, hasData: true });
  });

  it('valor do seguro de vida: consta ou não na folha, sem o valor', () => {
    const amountOf = (employeeNumber: string) => toBenefitReply(benefitsOf(employeeNumber), 'life-insurance-amount', 'Ana');
    expect(amountOf('00101')).toEqual({
      text: `Ana, o seguro de vida consta na sua folha de novembro de 2026, mas eu não mostro o valor por aqui.${CLOSING}`,
      hasData: true,
    });
    // Quem não tem, sem folha e indisponível: os mesmos textos de "eu tenho seguro de vida?"
    for (const employeeNumber of ['00102', '00103', '00301', '00208']) {
      expect(amountOf(employeeNumber)).toEqual(reply(employeeNumber, ['life-insurance']));
    }
  });

  describe('todos os benefícios', () => {
    const NOTICE = 'O plano de saúde e outros benefícios podem não aparecer aqui.';
    const allOf = (benefits: RmResult<PayrollBenefits>) => toBenefitReply(benefits, 'all', 'Ana');

    it('só o que aparece na folha, sem somar créditos e descontos', () => {
      expect(allOf(benefitsOf('00102'))).toEqual({
        text: `Ana, estes benefícios aparecem na sua folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 855,40\n- Vale refeição (restaurante): R$ 366,60\n- Vale transporte: R$ 387,20 entregues e R$ 173,28 de desconto\n- Plano odontológico: R$ 262,95 de desconto\n${NOTICE}${CLOSING}`,
        hasData: true,
      });
      expect(allOf(benefitsOf('00101'))).toEqual({
        text: `Ana, estes benefícios aparecem na sua folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 1.222,00\n- Plano odontológico: R$ 87,65 de desconto\n- Assiduidade: R$ 213,45\n- Seguro de vida\n${NOTICE}${CLOSING}`,
        hasData: true,
      });
    });

    it('sem a confirmação recente, sai sem a assiduidade, com o mesmo aviso para quem recebe e para quem não recebe', () => {
      const withoutAttendance = (benefits: RmResult<PayrollBenefits>) =>
        toBenefitReply(benefits, 'all', 'Ana', { hidesAttendance: true });
      const howToSee = 'Para ver a assiduidade, pergunte: "recebi assiduidade?"';
      expect(withoutAttendance(benefitsOf('00101'))).toEqual({
        text: `Ana, estes benefícios aparecem na sua folha de novembro de 2026:\n- Vale alimentação (mercado): R$ 1.222,00\n- Plano odontológico: R$ 87,65 de desconto\n- Seguro de vida\n${NOTICE}\n${howToSee}${CLOSING}`,
        hasData: true,
      });
      expect(withoutAttendance(benefitsOf('00102')).text).toContain(`${NOTICE}\n${howToSee}${CLOSING}`);
      expect(withoutAttendance(benefitsOf('00302'))).toEqual({ text: howToSee + CLOSING, hasData: false });
    });

    it('vale transporte só com a entrega ou só com o desconto', () => {
      expect(allOf(changedPayroll({ transportDeduction: null })).text).toContain('- Vale transporte: R$ 387,20 entregues\n');
      expect(allOf(changedPayroll({ transportAllowance: 0 })).text).toContain('- Vale transporte: R$ 173,28 de desconto\n');
    });

    it.each([
      ['00302', `Ana, não encontrei benefícios na sua folha de novembro de 2026.${CLOSING}`],
      ['00103', `Ana, não encontrei benefícios em uma folha recente.${CLOSING}`],
      ['00301', `Não encontrei uma folha recente para consultar.${CLOSING}`],
      [
        '00208',
        'Não consegui consultar os seus benefícios agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
      ],
    ])('sem dados (%s)', (employeeNumber, text) => {
      expect(allOf(benefitsOf(employeeNumber))).toEqual({ text, hasData: false });
    });
  });

  it('não tem o que pediu, mas tem o outro: diz qual aparece, sem o valor', () => {
    expect(reply('00101', ['meal'])).toEqual({
      text: `Ana, não encontrei vale refeição na sua folha de novembro de 2026, mas aparece vale alimentação. Para ver, pergunte: "quanto é o meu vale alimentação?"${CLOSING}`,
      hasData: false,
    });
    for (const foodAllowance of [0, null]) {
      expect(toBenefitReply(changedPayroll({ foodAllowance }), ['food'], 'Ana')).toEqual({
        text: `Ana, não encontrei vale alimentação na sua folha de novembro de 2026, mas aparece vale refeição. Para ver, pergunte: "quanto é o meu vale refeição?"${CLOSING}`,
        hasData: false,
      });
    }
  });

  it('os três, sem vale alimentação: um trecho para cada um dos outros', () => {
    expect(toBenefitReply(changedPayroll({ foodAllowance: null }), ALL, 'Ana').text).toBe(
      `Ana, este é o seu vale refeição na folha de novembro de 2026:\n- Vale refeição (restaurante): R$ 366,60\n\nEste é o seu vale transporte na folha de novembro de 2026:\n${TRANSPORT_LINES}\nNessa folha, não aparece vale alimentação.${CLOSING}`,
    );
  });

  it.each<[Benefit[], string, string]>([
    [['food'], 'vale alimentação', 'o seu vale alimentação'],
    [['meal'], 'vale refeição', 'o seu vale refeição'],
    [BOTH, 'vale alimentação nem vale refeição', 'o seu vale alimentação e o seu vale refeição'],
    [
      ALL,
      'vale alimentação, vale refeição nem vale transporte',
      'o seu vale alimentação, o seu vale refeição e o seu vale transporte',
    ],
    [['transport'], 'vale transporte', 'o seu vale transporte'],
    [['dental'], 'plano odontológico', 'o seu plano odontológico'],
    [['attendance'], 'assiduidade', 'a sua assiduidade'],
    [['life-insurance'], 'seguro de vida', 'o seu seguro de vida'],
  ])('%j: zerado, sem folha e indisponível', (benefits, missing, own) => {
    expect(reply('00302', benefits)).toEqual({
      text: `Ana, não encontrei ${missing} na sua folha de novembro de 2026.${CLOSING}`,
      hasData: false,
    });
    expect(reply('00103', benefits)).toEqual({
      text: `Ana, não encontrei ${missing} em uma folha recente.${CLOSING}`,
      hasData: false,
    });
    expect(reply('00208', benefits)).toEqual({
      text: `Não consegui consultar ${own} agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.`,
      hasData: false,
    });
  });

  it('sem lançamento é o mesmo que zerado', () => {
    expect(reply('00101', ['transport']).text).toBe(
      `Ana, não encontrei vale transporte na sua folha de novembro de 2026.${CLOSING}`,
    );
  });

  it('folha antiga: o mesmo texto em todos os assuntos, sem mês nem valor', () => {
    for (const benefits of [...BENEFITS.map((benefit) => [benefit]), BOTH, ALL]) {
      expect(reply('00301', benefits)).toEqual({
        text: `Não encontrei uma folha recente para consultar.${CLOSING}`,
        hasData: false,
      });
    }
  });

  it('sem o nome, começa com maiúscula', () => {
    const textOf = (employeeNumber: string, benefits: Benefit[]) => toBenefitReply(benefitsOf(employeeNumber), benefits).text;
    expect(textOf('00102', BOTH)).toMatch(/^Estes são o seu vale alimentação/);
    expect(textOf('00101', ['food'])).toMatch(/^Este é o seu vale alimentação/);
    expect(textOf('00101', ['meal'])).toMatch(/^Não encontrei vale refeição/);
    expect(textOf('00101', ['attendance'])).toMatch(/^Você recebeu/);
    expect(textOf('00103', ['dental'])).toMatch(/^Não encontrei plano odontológico/);
  });

  it('nenhum texto diz que a pessoa não tem direito', () => {
    for (const { benefits } of SIMULATED_REGISTRATIONS) {
      for (const asked of [...BENEFITS.map((benefit) => [benefit]), BOTH, ALL]) {
        expect(toBenefitReply(benefits, asked, 'Ana').text).not.toMatch(/direito|não tem/);
      }
    }
  });
});
