import { describe, expect, it } from 'vitest';
import { toPaymentData } from '../src/rm/payment-rows.js';
import { paymentRow, sqlDate } from './helpers/rm-rows.js';

const TODAY = '2026-12-15';
const translate = (changes: Record<string, unknown> = {}, today = TODAY) => toPaymentData([paymentRow(changes)], today);
const linked = (amount: number) => ({ amount, isSalaryLinked: true });
const NO_PAYROLL = {
  ANOCOMP: null, MESCOMP: null, DATA_PAGAMENTO: null,
  PROVENTOS: null, DESCONTOS: null, LIQUIDO: null, INSS: null, IRRF: null, BASEFGTS: null,
};

describe('linha de pagamento e cadastro', () => {
  it('traduz tudo, com a marca de ligado ao salário e sem o tipo de contrato', () => {
    expect(translate()).toEqual({
      admissionDate: '2021-12-01',
      salary: linked(2134.5),
      bank: { name: 'Banco Fictício de Teste', isSalaryLinked: true },
      payroll: {
        payrollStatus: 'recent',
        payrollYear: 2026,
        payrollMonth: 11,
        paymentDate: '2026-11-30',
        totals: { credits: 2347.95, deductions: 274.65, net: 2073.3, isSalaryLinked: true },
        inss: linked(187),
        incomeTax: linked(0),
        fgtsDeposit: linked(170.76),
      },
    });
  });

  it.each(['H', 'D', '', null])('com recebimento %j, não traz o salário', (CODRECEBIMENTO) => {
    expect(translate({ CODRECEBIMENTO })).toMatchObject({ salary: null, payroll: { totals: { net: 2073.3 } } });
  });

  it('salário ausente ou zerado não é mostrado, e o código aceita espaços no fim', () => {
    for (const SALARIO of [null, 0]) expect(translate({ SALARIO })).toMatchObject({ salary: null });
    expect(translate({ CODRECEBIMENTO: 'M ', CODTIPO: 'R ' })).toMatchObject({
      salary: linked(2134.5),
      payroll: { fgtsDeposit: linked(170.76) },
    });
  });

  it.each([
    ['N', 2134.5, linked(170.76)],
    ['R', 2888, linked(231.04)],
    ['N', 1234.56, linked(98.76)],
    ['Z', 2134.5, null],
    [null, 2134.5, null],
    ['N', 0, null],
    ['N', null, null],
  ])('FGTS do contrato %j com base %j', (CODTIPO, BASEFGTS, fgtsDeposit) => {
    expect(translate({ CODTIPO, BASEFGTS })).toMatchObject({ payroll: { fgtsDeposit } });
  });

  it.each([
    [2073.3, true],
    [2073.31, true],
    [2073.29, true],
    [2073.32, false],
    [2073.28, false],
    [1000, false],
    [null, false],
  ])('com o líquido %j, mostra os totais: %s', (LIQUIDO, isShown) => {
    const data = translate({ LIQUIDO });
    expect(data?.payroll).toMatchObject(isShown ? { totals: { net: LIQUIDO } } : { totals: null });
    expect(data?.payroll).toMatchObject({ inss: linked(187) });
  });

  it('INSS e Imposto de Renda ausentes não viram zero', () => {
    expect(translate({ INSS: null, IRRF: null })).toMatchObject({ payroll: { inss: null, incomeTax: null } });
  });

  it('a folha antiga vem sem valores, e o cadastro continua valendo', () => {
    expect(translate({}, '2027-01-31')).toMatchObject({ payroll: { payrollStatus: 'recent' } });
    expect(translate({}, '2027-02-01')).toEqual({
      admissionDate: '2021-12-01',
      salary: linked(2134.5),
      bank: { name: 'Banco Fictício de Teste', isSalaryLinked: true },
      payroll: { payrollStatus: 'stale', payrollYear: 2026, payrollMonth: 11 },
    });
  });

  it('sem nenhuma folha, só o cadastro', () => {
    expect(translate(NO_PAYROLL)).toMatchObject({ salary: linked(2134.5), payroll: null });
  });

  it('banco e admissão ausentes', () => {
    expect(translate({ BANCO: null, DATA_ADMISSAO: null })).toMatchObject({ bank: null, admissionDate: null });
    expect(translate({ BANCO: '  ' })).toMatchObject({ bank: null });
  });

  it.each<[string, unknown[]]>([
    ['nenhuma linha', []],
    ['mais de uma linha', [paymentRow(), paymentRow({ BANCO: 'Outro' })]],
    ['folha pela metade', [paymentRow({ DATA_PAGAMENTO: null })]],
    ['mês inválido', [paymentRow({ MESCOMP: 13 })]],
    ['valor em texto', [paymentRow({ SALARIO: '2134.50' })]],
    ['valor negativo', [paymentRow({ INSS: -1 })]],
    ['coluna ausente', [{ ...paymentRow(), LIQUIDO: undefined }]],
    ['data fora da meia-noite em UTC', [paymentRow({ DATA_ADMISSAO: new Date(sqlDate('2021-12-01').getTime() + 1) })]],
  ])('recusa %s', (_name, rows) => {
    expect(toPaymentData(rows, TODAY)).toBeUndefined();
  });
});
