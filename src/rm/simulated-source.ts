import type {
  EmployeeKey,
  PaymentData,
  PayrollBenefits,
  RecentPayroll,
  RmAccess,
  RmResult,
  RmSource,
  ThirteenthSalary,
  VacationPeriod,
} from './rm-source.js';

// Fonte simulada (RM_SOURCE=simulated): só pessoas fictícias, ligadas aos perfis de demonstração (employees.json).
// A coligada 99 não existe na empresa. Cada perfil tem uma chapa principal; as outras cobrem as demais situações.

export const SIMULATED_COMPANY_CODE = 99;

export interface SimulatedRegistration {
  /** Id do perfil de demonstração */
  employeeId: string;
  companyCode: number;
  employeeNumber: string;
  isPrimary: boolean;
  vacation: RmResult<VacationPeriod[]>;
  benefits: RmResult<PayrollBenefits>;
  payment: RmResult<PaymentData>;
  thirteenthSalary: RmResult<ThirteenthSalary>;
}

/** Período completo, com os 30 dias de saldo, mudado por cada situação */
const period = (changes: Partial<VacationPeriod> = {}): VacationPeriod => ({
  startDate: '2025-12-01',
  endDate: '2026-11-30',
  isComplete: true,
  referenceDate: '2026-11-30',
  calculationStatus: 'ok',
  accruedDays: 30,
  balanceDays: 30,
  daysToSchedule: 30,
  usedDays: 0,
  scheduledDays: 0,
  requestedDays: 0,
  ...changes,
});

const notCalculated = { accruedDays: null, balanceDays: null, daysToSchedule: null };

/** Folha de novembro de 2026 sem nenhum benefício, mudada por cada situação. Não vence: a idade só é conferida no SQL Server */
const payroll = (changes: Partial<RecentPayroll> = {}): RmResult<PayrollBenefits> => ({
  status: 'ok',
  data: {
    payrollStatus: 'recent',
    payrollYear: 2026,
    payrollMonth: 11,
    paymentDate: '2026-11-30',
    foodAllowance: null,
    mealAllowance: null,
    transportAllowance: null,
    transportDeduction: null,
    dentalPlanOwn: null,
    dentalPlanDependents: null,
    attendanceBonus: null,
    hasLifeInsurance: false,
    ...changes,
  },
});

const linked = (amount: number) => ({ amount, isSalaryLinked: true }) as const;

interface SimulatedPayment {
  admissionDate: string;
  salary: number;
  credits: number;
  deductions: number;
  net: number;
  inss: number;
  incomeTax: number;
  fgtsDeposit: number;
}

/**
 * Cadastro e folha de novembro de 2026, a mesma dos benefícios. Créditos menos descontos dá o valor líquido. Os vales
 * entregues são base na folha: não entram nos créditos
 */
const paid = ({ admissionDate, salary, credits, deductions, net, ...payroll }: SimulatedPayment): RmResult<PaymentData> => ({
  status: 'ok',
  data: {
    admissionDate,
    salary: linked(salary),
    bank: { name: 'Banco Fictício de Teste', isSalaryLinked: true },
    payroll: {
      payrollStatus: 'recent',
      payrollYear: 2026,
      payrollMonth: 11,
      paymentDate: '2026-11-30',
      totals: { credits, deductions, net, isSalaryLinked: true },
      inss: linked(payroll.inss),
      incomeTax: linked(payroll.incomeTax),
      fgtsDeposit: linked(payroll.fgtsDeposit),
    },
  },
});

/** 13º de 2026, com o valor já descontado de cada parcela paga */
const thirteenth = (firstNet: number, secondNet?: number): RmResult<ThirteenthSalary> => ({
  status: 'ok',
  data: {
    year: 2026,
    installments: {
      first: { net: linked(firstNet), paymentDate: '2026-11-19' },
      second: secondNet === undefined ? null : { net: linked(secondNet), paymentDate: '2026-12-18' },
    },
  },
});

const NOT_FOUND = { status: 'not-found' } as const;
const OFFLINE = { status: 'unavailable', reason: 'connection-failed' } as const;

const registration = (
  employeeId: string,
  employeeNumber: string,
  vacation: RmResult<VacationPeriod[]>,
  {
    isPrimary = false,
    benefits = NOT_FOUND,
    payment = NOT_FOUND,
    thirteenthSalary = NOT_FOUND,
  }: Partial<Pick<SimulatedRegistration, 'isPrimary' | 'benefits' | 'payment' | 'thirteenthSalary'>> = {},
): SimulatedRegistration => ({
  employeeId,
  companyCode: SIMULATED_COMPANY_CODE,
  employeeNumber,
  isPrimary,
  vacation,
  benefits,
  payment,
  thirteenthSalary,
});

const ok = (...data: VacationPeriod[]): RmResult<VacationPeriod[]> => ({ status: 'ok', data });

export const SIMULATED_REGISTRATIONS: readonly SimulatedRegistration[] = [
  // Período completo com saldo. Vale só alimentação, no valor integral da base, e sem vale transporte
  registration('ana', '00101', ok(period({ usedDays: 10, balanceDays: 20, daysToSchedule: 20 })), {
    isPrimary: true,
    benefits: payroll({
      foodAllowance: 1222,
      dentalPlanOwn: 87.65,
      attendanceBonus: { amount: 213.45, isSalaryLinked: true },
      hasLifeInsurance: true,
    }),
    // Créditos: salário e assiduidade, que não entra na base do FGTS. Descontos: INSS e odontológico. Sem Imposto de Renda
    payment: paid({
      admissionDate: '2021-12-01',
      salary: 2134.5,
      credits: 2347.95,
      deductions: 274.65,
      net: 2073.3,
      inss: 187,
      incomeTax: 0,
      fgtsDeposit: 170.76,
    }),
    // Só a 1ª parcela: metade do salário
    thirteenthSalary: thirteenth(1067.25),
  }),
  // Dois períodos ao mesmo tempo: um completo e o seguinte em andamento. Vale dividido em 70% e 30%
  registration(
    'bruno',
    '00102',
    ok(
      period({ startDate: '2025-08-01', endDate: '2026-07-31' }),
      period({
        startDate: '2026-08-01',
        endDate: '2027-07-31',
        isComplete: false,
        accruedDays: 10,
        balanceDays: 10,
        daysToSchedule: 10,
      }),
    ),
    {
      isPrimary: true,
      benefits: payroll({
        foodAllowance: 855.4,
        mealAllowance: 366.6,
        transportAllowance: 387.2,
        transportDeduction: 173.28,
        dentalPlanOwn: 87.65,
        dentalPlanDependents: 175.3,
      }),
      // Descontos: INSS, Imposto de Renda, vale transporte (6% do salário) e odontológico. O valor do imposto é ilustrativo
      payment: paid({
        admissionDate: '2023-08-01',
        salary: 2888,
        credits: 2888,
        deductions: 688.61,
        net: 2199.39,
        inss: 235.61,
        incomeTax: 16.77,
        fgtsDeposit: 231.04,
      }),
      // 2ª parcela: créditos de 2.888,00 e descontos de 1.679,61
      thirteenthSalary: thirteenth(1444, 1208.39),
    },
  ),
  // PJ e estagiário: nenhum período de férias e nenhuma folha no RM
  registration('carla', '00103', NOT_FOUND, { isPrimary: true }),
  registration('diego', '00104', NOT_FOUND),
  // Saldo com férias marcadas e zero a marcar
  registration('ana', '00201', ok(period({ scheduledDays: 30, daysToSchedule: 0 }))),
  // Saldo zerado
  registration('ana', '00202', ok(period({ usedDays: 30, balanceDays: 0, daysToSchedule: 0 }))),
  // Férias pedidas e não aprovadas: não mudam o saldo
  registration('bruno', '00203', ok(period({ requestedDays: 15 }))),
  // Cada situação sem cálculo
  registration(
    'bruno',
    '00204',
    ok(
      period({
        startDate: '2025-10-01',
        endDate: '2026-09-30',
        referenceDate: '2026-09-30',
        calculationStatus: 'stale-payroll-period',
        ...notCalculated,
      }),
    ),
  ),
  registration('bruno', '00205', ok(period({ endDate: '2026-11-15', calculationStatus: 'non-standard-period', ...notCalculated }))),
  registration('ana', '00206', ok(period({ calculationStatus: 'unsupported-status', ...notCalculated }))),
  registration('ana', '00207', ok(period({ calculationStatus: 'absences-to-review', ...notCalculated }))),
  // RM fora do ar. É a principal do Diego, para esta resposta poder ser vista no simulador
  registration('diego', '00208', OFFLINE, { isPrimary: true, benefits: OFFLINE, payment: OFFLINE, thirteenthSalary: OFFLINE }),
  // Folha antiga
  registration('ana', '00301', NOT_FOUND, {
    benefits: { status: 'ok', data: { payrollStatus: 'stale', payrollYear: 2026, payrollMonth: 6 } },
  }),
  // Lançamentos zerados
  registration('bruno', '00302', NOT_FOUND, {
    benefits: payroll({
      foodAllowance: 0,
      mealAllowance: 0,
      transportAllowance: 0,
      transportDeduction: 0,
      dentalPlanOwn: 0,
      dentalPlanDependents: 0,
      attendanceBonus: { amount: 0, isSalaryLinked: true },
    }),
  }),
];

/** Chapa principal do perfil de demonstração, a usada no chat */
export function simulatedEmployeeKey(employeeId: string): EmployeeKey | undefined {
  const found = SIMULATED_REGISTRATIONS.find((entry) => entry.isPrimary && entry.employeeId === employeeId);
  return found && { companyCode: found.companyCode, employeeNumber: found.employeeNumber };
}

const findRegistration = ({ companyCode, employeeNumber }: EmployeeKey) =>
  SIMULATED_REGISTRATIONS.find((entry) => entry.companyCode === companyCode && entry.employeeNumber === employeeNumber);

export class SimulatedRmSource implements RmSource {
  readonly kind = 'simulated';

  // Cópias: quem chamou pode alterar o resultado sem mudar os dados simulados
  async findVacationPeriods(key: EmployeeKey): Promise<RmResult<VacationPeriod[]>> {
    return structuredClone(findRegistration(key)?.vacation ?? NOT_FOUND);
  }

  async findBenefits(key: EmployeeKey): Promise<RmResult<PayrollBenefits>> {
    return structuredClone(findRegistration(key)?.benefits ?? NOT_FOUND);
  }

  async findPayment(key: EmployeeKey): Promise<RmResult<PaymentData>> {
    return structuredClone(findRegistration(key)?.payment ?? NOT_FOUND);
  }

  async findThirteenthSalary(key: EmployeeKey): Promise<RmResult<ThirteenthSalary>> {
    return structuredClone(findRegistration(key)?.thirteenthSalary ?? NOT_FOUND);
  }

  async checkAccess(): Promise<RmAccess> {
    return { status: 'no-connection' };
  }

  async close() {}
}
