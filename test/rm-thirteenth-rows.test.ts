import { describe, expect, it } from 'vitest';
import { toThirteenthSalary } from '../src/rm/thirteenth-rows.js';
import { firstInstallmentRow, secondInstallmentRow, sqlDate } from './helpers/rm-rows.js';

const installment = (amount: number, paymentDate: string) => ({ net: { amount, isSalaryLinked: true }, paymentDate });
const FIRST = installment(1444, '2026-11-19');
const SECOND = installment(1208.39, '2026-12-18');

describe('linhas do 13º', () => {
  it('traduz as duas parcelas, com a marca de ligado ao salário e sem créditos nem descontos', () => {
    expect(toThirteenthSalary([firstInstallmentRow(), secondInstallmentRow()])).toEqual({
      year: 2026,
      installments: { first: FIRST, second: SECOND },
    });
  });

  it('com uma parcela só, a outra é null, nunca zero', () => {
    expect(toThirteenthSalary([firstInstallmentRow()])?.installments).toEqual({ first: FIRST, second: null });
    expect(toThirteenthSalary([secondInstallmentRow()])?.installments).toEqual({ first: null, second: SECOND });
  });

  it('a parcela vem do evento, e não do mês', () => {
    const row = firstInstallmentRow({ MESCOMP: 12 });
    expect(toThirteenthSalary([row])?.installments).toEqual({ first: FIRST, second: null });
  });

  it('usa só o ano mais recente, em qualquer ordem', () => {
    const previous = [firstInstallmentRow({ ANOCOMP: 2025 }), secondInstallmentRow({ ANOCOMP: 2025, LIQUIDO: null })];
    for (const rows of [[...previous, firstInstallmentRow()], [firstInstallmentRow(), ...previous]]) {
      expect(toThirteenthSalary(rows)).toEqual({ year: 2026, installments: { first: FIRST, second: null } });
    }
  });

  it.each([
    [1208.39, true],
    [1208.4, true],
    [1208.38, true],
    [1208.41, false],
    [1208.37, false],
    [null, false],
  ])('com o líquido %j, mostra a parcela: %s', (LIQUIDO, isShown) => {
    const installments = toThirteenthSalary([secondInstallmentRow({ LIQUIDO })])?.installments;
    if (isShown) expect(installments).toMatchObject({ second: { net: { amount: LIQUIDO } } });
    else expect(installments).toBeNull();
  });

  it.each<[string, unknown[]]>([
    ['as duas parcelas na mesma folha', [firstInstallmentRow({ TEM_SEGUNDA: 1 })]],
    ['nenhuma parcela na folha', [firstInstallmentRow({ TEM_PRIMEIRA: 0 })]],
    ['uma folha clara e outra não', [firstInstallmentRow(), secondInstallmentRow({ TEM_SEGUNDA: 0 })]],
    ['a mesma parcela em duas folhas', [firstInstallmentRow(), firstInstallmentRow({ MESCOMP: 12 })]],
  ])('não mostra nada com %s', (_name, rows) => {
    expect(toThirteenthSalary(rows)).toEqual({ year: 2026, installments: null });
  });

  it.each<[string, unknown[]]>([
    ['nenhuma linha', []],
    ['outro mês', [firstInstallmentRow({ MESCOMP: 10 })]],
    ['marca fora do formato', [firstInstallmentRow({ TEM_PRIMEIRA: 2 })]],
    ['valor em texto', [firstInstallmentRow({ LIQUIDO: '1444.00' })]],
    ['valor negativo', [firstInstallmentRow({ DESCONTOS: -1 })]],
    ['data ausente', [firstInstallmentRow({ DATA_PAGAMENTO: null })]],
    ['data fora da meia-noite em UTC', [firstInstallmentRow({ DATA_PAGAMENTO: new Date(sqlDate('2026-11-19').getTime() + 1) })]],
  ])('recusa %s', (_name, rows) => {
    expect(toThirteenthSalary(rows)).toBeUndefined();
  });
});
