import { describe, expect, it } from 'vitest';
import { toPayrollBenefits } from '../src/rm/benefit-rows.js';
import { benefitRow, sqlDate } from './helpers/rm-rows.js';

const TODAY = '2026-12-15';

describe('linhas de benefícios', () => {
  it('traduz pelo código do evento, com o mês, o ano e a data de pagamento da folha', () => {
    const codes = { '0277': 855.4, '0329': 366.6, '0006': 173.28, '0032': 387.2, '0257': 87.65, '0386': 175.3, '0399': 213.45 };
    const rows = Object.entries(codes).map(([CODEVENTO, VALOR]) => benefitRow({ CODEVENTO, VALOR }));
    expect(toPayrollBenefits(rows, TODAY)).toEqual({
      payrollStatus: 'recent',
      payrollYear: 2026,
      payrollMonth: 11,
      paymentDate: '2026-11-30',
      foodAllowance: 855.4,
      mealAllowance: 366.6,
      transportDeduction: 173.28,
      transportAllowance: 387.2,
      dentalPlanOwn: 87.65,
      dentalPlanDependents: 175.3,
      attendanceBonus: { amount: 213.45, isSalaryLinked: true },
      hasLifeInsurance: false,
    });
  });

  it('a descrição não muda nada, mesmo ausente', () => {
    const expected = toPayrollBenefits([benefitRow()], TODAY);
    expect(expected).toBeDefined();
    for (const DESCRICAO of ['SEGURO DE VIDA', '', null, undefined]) {
      expect(toPayrollBenefits([benefitRow({ DESCRICAO })], TODAY)).toEqual(expected);
    }
  });

  it('sem lançamento é null, e zerado continua zero', () => {
    expect(toPayrollBenefits([benefitRow({ VALOR: 0 })], TODAY)).toMatchObject({
      foodAllowance: 0,
      mealAllowance: null,
      attendanceBonus: null,
    });
  });

  it.each(['0441', '0442'])('seguro de vida (%s): só se consta, sem o valor', (CODEVENTO) => {
    const benefits = toPayrollBenefits([benefitRow({ CODEVENTO, VALOR: 19.37 })], TODAY);
    expect(benefits).toMatchObject({ hasLifeInsurance: true });
    expect(JSON.stringify(benefits)).not.toContain('19.37');
    expect(toPayrollBenefits([benefitRow({ CODEVENTO, VALOR: 0 })], TODAY)).toMatchObject({ hasLifeInsurance: false });
  });

  it.each([
    ['2026-11-30', 'recent'],
    ['2027-01-31', 'recent'],
    ['2027-02-01', 'stale'],
    ['2027-11-15', 'stale'],
  ])('folha de novembro de 2026 em %s: %s', (today, payrollStatus) => {
    expect(toPayrollBenefits([benefitRow()], today)).toMatchObject({ payrollStatus });
  });

  it('a folha antiga não traz nenhum valor', () => {
    expect(toPayrollBenefits([benefitRow()], '2027-02-01')).toEqual({
      payrollStatus: 'stale',
      payrollYear: 2026,
      payrollMonth: 11,
    });
  });

  it.each<[string, unknown[]]>([
    ['nenhuma linha', []],
    ['código desconhecido', [benefitRow({ CODEVENTO: '9999' })]],
    ['código repetido', [benefitRow(), benefitRow({ DESCRICAO: 'OUTRA' })]],
    ['folhas diferentes', [benefitRow(), benefitRow({ CODEVENTO: '0329', MESCOMP: 10 })]],
    ['mês inválido', [benefitRow({ MESCOMP: 13 })]],
    ['valor em texto', [benefitRow({ VALOR: '855.40' })]],
    ['valor negativo', [benefitRow({ VALOR: -1 })]],
    ['sem data de pagamento', [benefitRow({ DATA_PAGAMENTO: null })]],
    ['data fora da meia-noite em UTC', [benefitRow({ DATA_PAGAMENTO: new Date('2026-11-30T03:00:00.000Z') })]],
    ['uma linha boa e uma ruim', [benefitRow(), benefitRow({ CODEVENTO: '0329', DATA_PAGAMENTO: sqlDate('2026-11-30'), VALOR: null })]],
  ])('recusa %s', (_name, rows) => {
    expect(toPayrollBenefits(rows, TODAY)).toBeUndefined();
  });
});
