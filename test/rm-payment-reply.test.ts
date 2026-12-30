import { describe, expect, it } from 'vitest';
import type { QueriedPayment } from '../src/pipeline/payment-question.js';
import {
  tenureBetween,
  toFixedPaymentReply,
  toPaymentReply,
  toThirteenthSalaryReply,
} from '../src/rm/payment-reply.js';
import { toPaymentData } from '../src/rm/payment-rows.js';
import type { PaymentData, RmResult } from '../src/rm/rm-source.js';
import { SIMULATED_REGISTRATIONS } from '../src/rm/simulated-source.js';
import { toThirteenthSalary } from '../src/rm/thirteenth-rows.js';
import { firstInstallmentRow, paymentRow, secondInstallmentRow } from './helpers/rm-rows.js';

const TODAY = '2026-12-15';
const CLOSING = '\n\nPara confirmar ou tirar dúvidas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.';
const FROM_PAYROLL: QueriedPayment[] = ['last-payment', 'inss', 'income-tax', 'fgts', 'payment-date'];
const ALL: QueriedPayment[] = ['salary', 'bank', 'tenure', ...FROM_PAYROLL];

const paymentOf = (employeeNumber: string) =>
  SIMULATED_REGISTRATIONS.find((entry) => entry.employeeNumber === employeeNumber)!.payment;

/** Resposta à linha do RM mudada por cada teste */
function replyToRow(question: QueriedPayment, changes: Record<string, unknown>, today = TODAY) {
  const data = toPaymentData([paymentRow(changes)], today);
  if (!data) throw new Error('Linha fora do formato');
  return toPaymentReply({ status: 'ok', data }, question, today, 'Ana');
}

describe('resposta de pagamento e cadastro', () => {
  it.each<[QueriedPayment, string]>([
    [
      'salary',
      'Ana, o seu salário no cadastro é de R$ 2.134,50. Para ver o que caiu na conta, pergunte: "quanto eu recebi no último pagamento?"',
    ],
    [
      'last-payment',
      'Ana, esta é a sua folha de novembro de 2026, paga em 30/11/2026:\n- Total de créditos: R$ 2.347,95\n- Total de descontos: R$ 274,65\n- Valor líquido: R$ 2.073,30',
    ],
    ['inss', 'Ana, o desconto de INSS na sua folha de novembro de 2026 foi de R$ 187,00.'],
    [
      'income-tax',
      'Ana, consultei a sua folha de novembro de 2026: não houve desconto de Imposto de Renda nessa folha.',
    ],
    [
      'fgts',
      'Ana, o depósito do seu FGTS sobre a folha de novembro de 2026 é de R$ 170,76. Quem paga é a empresa, ele não sai do seu salário. O saldo total aparece no aplicativo FGTS, da Caixa.',
    ],
    [
      'payment-date',
      'Ana, a sua última folha, de novembro de 2026, foi paga em 30/11/2026. A data do próximo pagamento, a equipe de Pessoas confirma.',
    ],
    ['bank', 'Ana, o seu salário é depositado no Banco Fictício de Teste.'],
    ['tenure', 'Ana, a sua admissão foi em 01/12/2021. Você trabalha aqui há 5 anos.'],
  ])('Ana, %s: o texto exato', (question, text) => {
    expect(toPaymentReply(paymentOf('00101'), question, TODAY, 'Ana')).toEqual({ text: text + CLOSING, hasData: true });
  });

  it('Bruno tem desconto de Imposto de Renda e o tempo em anos e meses', () => {
    const ask = (question: QueriedPayment) => toPaymentReply(paymentOf('00102'), question, TODAY, 'Bruno').text;
    expect(ask('income-tax')).toBe(
      `Bruno, o desconto de Imposto de Renda na sua folha de novembro de 2026 foi de R$ 16,77.${CLOSING}`,
    );
    expect(ask('last-payment')).toContain(
      '- Total de créditos: R$ 2.888,00\n- Total de descontos: R$ 688,61\n- Valor líquido: R$ 2.199,39',
    );
    expect(ask('tenure')).toContain('há 3 anos e 4 meses.');
  });

  it('sem o nome, começa com maiúscula', () => {
    expect(toPaymentReply(paymentOf('00101'), 'bank', TODAY).text).toMatch(/^O seu salário é depositado/);
  });

  it('INSS zerado também diz que não houve desconto', () => {
    expect(replyToRow('inss', { INSS: 0 }).text).toContain('não houve desconto de INSS nessa folha.');
  });

  it.each<[string, QueriedPayment, Record<string, unknown>, string]>([
    ['horista', 'salary', { CODRECEBIMENTO: 'H' }, 'o seu salário'],
    ['outro contrato', 'fgts', { CODTIPO: 'Z' }, 'o depósito do seu FGTS'],
    ['totais que não fecham', 'last-payment', { LIQUIDO: 2000 }, 'os totais da sua folha'],
    ['INSS ausente', 'inss', { INSS: null }, 'o seu desconto de INSS'],
    ['Imposto de Renda ausente', 'income-tax', { IRRF: null }, 'o seu desconto de Imposto de Renda'],
    ['admissão ausente', 'tenure', { DATA_ADMISSAO: null }, 'a sua data de admissão'],
  ])('%s: diz que não consegue mostrar com segurança, sem nenhum valor', (_name, question, changes, item) => {
    expect(replyToRow(question, changes)).toEqual({
      text: `Ana, eu não consigo mostrar ${item} com segurança por aqui.${CLOSING}`,
      hasData: false,
    });
  });

  it('nome do banco com e sem "Banco" no começo, e banco ausente', () => {
    const bank = (BANCO: string | null) => replyToRow('bank', { BANCO });
    expect(bank('Fictício S.A.').text).toBe(`Ana, o seu salário é depositado no banco Fictício S.A.${CLOSING}`);
    expect(bank('BANCO FICTICIO').text).toBe(`Ana, o seu salário é depositado no BANCO FICTICIO.${CLOSING}`);
    expect(bank(null)).toEqual({ text: `Ana, não encontrei o banco no seu cadastro.${CLOSING}`, hasData: false });
  });

  it('folha antiga ou nenhuma folha: sem valores, e o cadastro continua valendo', () => {
    const noPayroll: RmResult<PaymentData> = {
      status: 'ok',
      data: { ...toPaymentData([paymentRow()], TODAY)!, payroll: null },
    };
    for (const question of FROM_PAYROLL) {
      const expected = { text: `Não encontrei uma folha recente para consultar.${CLOSING}`, hasData: false };
      expect(replyToRow(question, {}, '2027-02-01')).toEqual(expected);
      expect(toPaymentReply(noPayroll, question, TODAY, 'Ana')).toEqual(expected);
    }
    for (const question of ['salary', 'bank', 'tenure'] as const) {
      expect(replyToRow(question, {}, '2027-02-01').hasData).toBe(true);
    }
  });

  it('não encontrado e RM fora do ar, em todos os assuntos', () => {
    for (const question of ALL) {
      expect(toPaymentReply(paymentOf('00103'), question, TODAY, 'Carla')).toEqual({
        text: `Carla, não encontrei os seus dados de pagamento e cadastro.${CLOSING}`,
        hasData: false,
      });
      expect(toPaymentReply(paymentOf('00208'), question, TODAY, 'Diego')).toEqual({
        text: 'Não consegui consultar os seus dados de pagamento e cadastro agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
        hasData: false,
      });
    }
  });

  it('textos fixos do saldo do FGTS e da agência ou conta', () => {
    expect(toFixedPaymentReply('fgts-balance', 'Ana')).toBe(
      `Ana, o saldo do seu FGTS aparece no aplicativo FGTS, da Caixa. Por aqui, eu mostro só o depósito do mês.${CLOSING}`,
    );
    expect(toFixedPaymentReply('bank-account')).toBe(`Por segurança, eu não mostro agência nem conta.${CLOSING}`);
  });
});

describe('resposta do 13º', () => {
  const thirteenthOf = (employeeNumber: string) =>
    SIMULATED_REGISTRATIONS.find((entry) => entry.employeeNumber === employeeNumber)!.thirteenthSalary;
  const replyToRows = (rows: unknown[], today = TODAY) => {
    const data = toThirteenthSalary(rows);
    if (!data) throw new Error('Linhas fora do formato');
    return toThirteenthSalaryReply({ status: 'ok', data }, today, 'Ana');
  };

  it('com as duas parcelas: o texto exato', () => {
    expect(toThirteenthSalaryReply(thirteenthOf('00102'), '2026-12-29', 'Bruno')).toEqual({
      text: `Bruno, este é o seu 13º de 2026, já com os descontos:\n- 1ª parcela: R$ 1.444,00, paga em 19/11/2026\n- 2ª parcela: R$ 1.208,39, paga em 18/12/2026${CLOSING}`,
      hasData: true,
    });
  });

  it('só com a 1ª: não calcula nem estima a 2ª', () => {
    expect(toThirteenthSalaryReply(thirteenthOf('00101'), '2026-12-29', 'Ana')).toEqual({
      text: `Ana, este é o seu 13º de 2026, já com os descontos:\n- 1ª parcela: R$ 1.067,25, paga em 19/11/2026\n- 2ª parcela: ainda não aparece no sistema${CLOSING}`,
      hasData: true,
    });
  });

  it('só com a 2ª: diz onde a 1ª não apareceu, sem "ainda"', () => {
    expect(replyToRows([secondInstallmentRow()]).text).toContain(
      '\n- 1ª parcela: não aparece nos pagamentos de novembro e dezembro\n- 2ª parcela: R$ 1.208,39, paga em 18/12/2026',
    );
  });

  it('ano anterior ao atual: avisa que o atual ainda não aparece', () => {
    const rows = [firstInstallmentRow(), secondInstallmentRow()];
    expect(replyToRows(rows, '2026-12-31').text).not.toContain('ainda não aparece');
    expect(replyToRows(rows, '2027-01-01').text).toContain(
      `paga em 18/12/2026\n\nO 13º de 2027 ainda não aparece no sistema.${CLOSING}`,
    );
  });

  it('parcela que não dá para mostrar com segurança: nenhum valor', () => {
    expect(replyToRows([firstInstallmentRow(), secondInstallmentRow({ LIQUIDO: null })])).toEqual({
      text: `Ana, eu não consigo mostrar o seu 13º com segurança por aqui.${CLOSING}`,
      hasData: false,
    });
  });

  it('não encontrado, RM fora do ar e sem o nome', () => {
    expect(toThirteenthSalaryReply(thirteenthOf('00103'), TODAY, 'Carla')).toEqual({
      text: `Carla, não encontrei nenhum pagamento recente do seu 13º.${CLOSING}`,
      hasData: false,
    });
    expect(toThirteenthSalaryReply(thirteenthOf('00208'), TODAY, 'Diego')).toEqual({
      text: 'Não consegui consultar o seu 13º agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
      hasData: false,
    });
    expect(toThirteenthSalaryReply(thirteenthOf('00101'), TODAY).text).toMatch(/^Este é o seu 13º de 2026/);
  });
});

describe('tempo de trabalho', () => {
  it.each([
    ['2021-12-01', '2026-12-01', 5, 0],
    ['2021-12-01', '2026-11-30', 4, 11],
    ['2025-12-15', '2026-12-15', 1, 0],
    ['2026-11-15', '2026-12-15', 0, 1],
    ['2026-11-16', '2026-12-15', 0, 0],
    ['2026-12-15', '2026-12-15', 0, 0],
  ])('de %s a %s: %i anos e %i meses', (admissionDate, today, years, months) => {
    expect(tenureBetween(admissionDate, today)).toEqual({ years, months });
  });

  it('singular, menos de um mês e admissão no futuro', () => {
    const tenure = (day: string) => replyToRow('tenure', { DATA_ADMISSAO: new Date(`${day}T00:00:00.000Z`) });
    expect(tenure('2025-11-15').text).toContain('há 1 ano e 1 mês.');
    expect(tenure('2026-12-01').text).toContain('há menos de 1 mês.');
    expect(tenure('2026-12-16')).toMatchObject({ text: expect.stringContaining('com segurança'), hasData: false });
  });
});
