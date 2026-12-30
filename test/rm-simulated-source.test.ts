import { describe, expect, it } from 'vitest';
import { employees } from '../src/data/loader.js';
import type { VacationPeriod } from '../src/rm/rm-source.js';
import { parsePhone } from '../src/rm/phone.js';
import { isoDay } from '../src/rm/sql-day.js';
import { SIMULATED_PEOPLE, SIMULATED_REGISTRATIONS, SimulatedRmSource } from '../src/rm/simulated-source.js';
import { identityOfPerson, simulatedPerson } from './helpers/rm-people.js';

const source = new SimulatedRmSource();
const find = (employeeNumber: string, companyCode = 99) => source.findVacationPeriods({ companyCode, employeeNumber });

const periods: VacationPeriod[] = SIMULATED_REGISTRATIONS.flatMap(({ vacation }) =>
  vacation.status === 'ok' ? vacation.data : [],
);

describe('fonte simulada do RM', () => {
  it('usa a coligada 99, chapas únicas de 5 dígitos com zero à esquerda e uma principal por perfil cadastrado', () => {
    const numbers = SIMULATED_REGISTRATIONS.map(({ employeeNumber }) => employeeNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
    for (const { companyCode, employeeNumber } of SIMULATED_REGISTRATIONS) {
      expect(companyCode).toBe(99);
      expect(employeeNumber).toMatch(/^0\d{4}$/);
    }
    const registered = employees.filter(({ cadastrado }) => cadastrado).map(({ id }) => id);
    const primary = SIMULATED_REGISTRATIONS.filter(({ isPrimary }) => isPrimary).map(({ employeeId }) => employeeId);
    expect(primary.sort()).toEqual([...registered].sort());
    for (const { employeeId } of SIMULATED_REGISTRATIONS) expect(registered).toContain(employeeId);
  });

  it('período completo com saldo', async () => {
    expect(await find('00101')).toMatchObject({ status: 'ok', data: [{ isComplete: true, balanceDays: 20 }] });
  });

  it('dois períodos ao mesmo tempo, do mais antigo para o mais novo', async () => {
    expect(await find('00102')).toMatchObject({
      status: 'ok',
      data: [
        { startDate: '2025-08-01', isComplete: true },
        { startDate: '2026-08-01', isComplete: false },
      ],
    });
  });

  it('saldo marcado, saldo zerado e férias pedidas', async () => {
    expect(await find('00201')).toMatchObject({ data: [{ balanceDays: 30, scheduledDays: 30, daysToSchedule: 0 }] });
    expect(await find('00202')).toMatchObject({ data: [{ balanceDays: 0, usedDays: 30 }] });
    expect(await find('00203')).toMatchObject({ data: [{ requestedDays: 15, scheduledDays: 0, daysToSchedule: 30 }] });
  });

  it('cobre todas as situações do cálculo, com null só quando não é ok', () => {
    expect(new Set(periods.map(({ calculationStatus }) => calculationStatus))).toEqual(
      new Set(['ok', 'stale-payroll-period', 'non-standard-period', 'unsupported-status', 'absences-to-review']),
    );
    for (const period of periods) {
      const values = [period.accruedDays, period.balanceDays, period.daysToSchedule];
      if (period.calculationStatus === 'ok') {
        expect(values).not.toContain(null);
        expect(period.balanceDays).toBe(period.accruedDays! - period.usedDays);
        expect(period.daysToSchedule).toBe(Math.max(period.balanceDays! - period.scheduledDays, 0));
      } else {
        expect(values).toEqual([null, null, null]);
      }
    }
  });

  it('não encontrada e RM indisponível', async () => {
    for (const result of [find('00103'), find('00104'), find('09999'), find('00101', 1), find('101')]) {
      expect(await result).toEqual({ status: 'not-found' });
    }
    expect(await find('00208')).toEqual({ status: 'unavailable', reason: 'connection-failed' });
  });

  it('benefícios de cada perfil, folha antiga e lançamentos zerados', async () => {
    const benefits = (employeeNumber: string) => source.findBenefits({ companyCode: 99, employeeNumber });
    expect(await benefits('00101')).toMatchObject({
      status: 'ok',
      data: {
        foodAllowance: 1222,
        mealAllowance: null,
        transportAllowance: null,
        dentalPlanDependents: null,
        attendanceBonus: { isSalaryLinked: true },
        hasLifeInsurance: true,
      },
    });
    const bruno = await benefits('00102');
    expect(bruno).toMatchObject({ data: { attendanceBonus: null, hasLifeInsurance: false } });
    if (bruno.status !== 'ok' || bruno.data.payrollStatus !== 'recent') throw new Error('Bruno sem folha');
    // 70% e 30% do valor integral
    expect(bruno.data.foodAllowance).toBeCloseTo(1222 * 0.7);
    expect(bruno.data.mealAllowance).toBeCloseTo(1222 * 0.3);
    expect(await benefits('00103')).toEqual({ status: 'not-found' });
    expect(await benefits('09999')).toEqual({ status: 'not-found' });
    expect(await benefits('00208')).toEqual({ status: 'unavailable', reason: 'connection-failed' });
    expect(await benefits('00301')).toMatchObject({ data: { payrollStatus: 'stale' } });
    expect(await benefits('00302')).toMatchObject({ data: { foodAllowance: 0, attendanceBonus: { amount: 0 } } });

    bruno.data.foodAllowance = 0;
    expect(await benefits('00102')).toMatchObject({ data: { foodAllowance: 855.4 } });
  });

  it('pagamento: a conta fecha e combina com os benefícios da mesma folha', async () => {
    const cents = (...amounts: (number | null | undefined)[]) =>
      amounts.reduce<number>((sum, amount) => sum + Math.round((amount ?? 0) * 100), 0);
    for (const [employeeNumber, hasIncomeTax] of [['00101', false], ['00102', true]] as const) {
      const key = { companyCode: 99, employeeNumber };
      const payment = await source.findPayment(key);
      const benefits = await source.findBenefits(key);
      if (payment.status !== 'ok' || payment.data.payroll?.payrollStatus !== 'recent') throw new Error('Sem pagamento');
      if (benefits.status !== 'ok' || benefits.data.payrollStatus !== 'recent') throw new Error('Sem benefícios');
      const { salary, bank, payroll } = payment.data;
      const { totals, inss, incomeTax, fgtsDeposit } = payroll;
      expect(cents(totals?.credits) - cents(totals?.deductions)).toBe(cents(totals?.net));
      // Os vales entregues são base na folha: não entram nos créditos
      expect(cents(totals?.credits)).toBe(cents(salary?.amount, benefits.data.attendanceBonus?.amount));
      const { transportDeduction, dentalPlanOwn, dentalPlanDependents } = benefits.data;
      expect(cents(totals?.deductions)).toBe(
        cents(inss?.amount, incomeTax?.amount, transportDeduction, dentalPlanOwn, dentalPlanDependents),
      );
      // A assiduidade não entra na base do FGTS
      expect(fgtsDeposit?.amount).toBeCloseTo(salary!.amount * 0.08, 2);
      expect(incomeTax!.amount > 0).toBe(hasIncomeTax);
      expect(payroll.paymentDate).toBe(benefits.data.paymentDate);
      expect(bank?.name).toContain('Fictício');
    }
  });

  it('pagamento: não encontrado e RM indisponível', async () => {
    const payment = (employeeNumber: string) => source.findPayment({ companyCode: 99, employeeNumber });
    for (const employeeNumber of ['00103', '00301', '09999']) {
      expect(await payment(employeeNumber)).toEqual({ status: 'not-found' });
    }
    expect(await payment('00208')).toEqual({ status: 'unavailable', reason: 'connection-failed' });
  });

  it('13º: as parcelas de cada pessoa, não encontrado e RM indisponível', async () => {
    const thirteenth = (employeeNumber: string) => source.findThirteenthSalary({ companyCode: 99, employeeNumber });
    const first = (amount: number) => ({ net: { amount, isSalaryLinked: true }, paymentDate: '2026-11-19' });
    expect(await thirteenth('00101')).toEqual({
      status: 'ok',
      data: { year: 2026, installments: { first: first(1067.25), second: null } },
    });
    const second = { net: { amount: 1208.39, isSalaryLinked: true }, paymentDate: '2026-12-18' };
    expect(await thirteenth('00102')).toEqual({
      status: 'ok',
      data: { year: 2026, installments: { first: first(1444), second } },
    });
    for (const employeeNumber of ['00103', '00301', '09999']) {
      expect(await thirteenth(employeeNumber)).toEqual({ status: 'not-found' });
    }
    expect(await thirteenth('00208')).toEqual({ status: 'unavailable', reason: 'connection-failed' });
  });

  it('identificação: cada perfil cadastrado encontra a chapa principal, com o contrato e o nível de employees.json', async () => {
    const registered = employees.flatMap((employee) => (employee.cadastrado ? [employee] : []));
    expect(SIMULATED_PEOPLE).toHaveLength(registered.length);
    for (const employee of registered) {
      const phone = parsePhone(employee.telefone);
      const birthDate = isoDay(employee.confirmacao.nascimento);
      if (!phone || !birthDate) throw new Error(`Perfil ${employee.id} com telefone ou nascimento fora do formato`);
      expect(await source.findRegistration(phone)).toEqual({ status: 'ok', data: 1 });
      const identity = { ...phone, birthDate, cpfPrefix: employee.confirmacao.digitosCpf };
      const primary = SIMULATED_REGISTRATIONS.find((entry) => entry.isPrimary && entry.employeeId === employee.id);
      expect(await source.findEmploymentLinks(identity)).toMatchObject({
        status: 'ok',
        data: [{ companyCode: 99, employeeNumber: primary?.employeeNumber, contractType: employee.contrato, level: employee.nivel }],
      });
      const mismatch = { ...identity, birthDate: '1970-01-01' };
      expect(await source.findEmploymentLinks(mismatch)).toEqual({ status: 'not-found' });
    }
    expect(await source.findRegistration({ areaCode: '62', lastDigits: '00000099' })).toEqual({ status: 'not-found' });
  });

  it.each([
    ['ativo', 'A', 'N', 1],
    ['afastado', 'P', 'N', 1],
    ['desligado', 'D', 'N', 0],
    ['prestador desligado', 'D', 'O', 0],
    ['prestador avulso', 'U', 'O', 1],
    ['U com outro tipo', 'U', 'N', 0],
  ])('identificação: %s (situação %s, tipo %s) tem %i vínculo(s)', async (_name, statusCode, contractCode, count) => {
    const person = simulatedPerson({ links: [{ employeeNumber: '00901', statusCode, contractCode, jobTitle: 'ANALISTA' }] });
    const people = new SimulatedRmSource([person]);
    const identity = identityOfPerson(person);
    const [registration, links] = [await people.findRegistration(identity), await people.findEmploymentLinks(identity)];
    if (count === 0) expect([registration, links]).toEqual([{ status: 'not-found' }, { status: 'not-found' }]);
    else expect([registration, links]).toMatchObject([{ status: 'ok', data: count }, { status: 'ok', data: [{ employeeNumber: '00901' }] }]);
  });

  it('alterar o resultado não muda os dados simulados', async () => {
    const first = await find('00101');
    if (first.status === 'ok') first.data[0]!.balanceDays = 0;
    expect(await find('00101')).toMatchObject({ data: [{ balanceDays: 20 }] });
  });
});
