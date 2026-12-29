import type { EmployeeKey, RmAccess, RmResult, RmSource, VacationPeriod } from './rm-source.js';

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

const registration = (
  employeeId: string,
  employeeNumber: string,
  vacation: RmResult<VacationPeriod[]>,
  isPrimary = false,
): SimulatedRegistration => ({ employeeId, companyCode: SIMULATED_COMPANY_CODE, employeeNumber, isPrimary, vacation });

const ok = (...data: VacationPeriod[]): RmResult<VacationPeriod[]> => ({ status: 'ok', data });

export const SIMULATED_REGISTRATIONS: readonly SimulatedRegistration[] = [
  // Período completo com saldo
  registration('ana', '00101', ok(period({ usedDays: 10, balanceDays: 20, daysToSchedule: 20 })), true),
  // Dois períodos ao mesmo tempo: um completo e o seguinte em andamento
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
    true,
  ),
  // PJ e estagiário: nenhum período de férias no RM
  registration('carla', '00103', { status: 'not-found' }, true),
  registration('diego', '00104', { status: 'not-found' }),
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
  registration('diego', '00208', { status: 'unavailable', reason: 'connection-failed' }, true),
];

/** Chapa principal do perfil de demonstração, a usada no chat */
export function simulatedEmployeeKey(employeeId: string): EmployeeKey | undefined {
  const found = SIMULATED_REGISTRATIONS.find((entry) => entry.isPrimary && entry.employeeId === employeeId);
  return found && { companyCode: found.companyCode, employeeNumber: found.employeeNumber };
}

export class SimulatedRmSource implements RmSource {
  readonly kind = 'simulated';

  async findVacationPeriods({ companyCode, employeeNumber }: EmployeeKey): Promise<RmResult<VacationPeriod[]>> {
    const found = SIMULATED_REGISTRATIONS.find(
      (entry) => entry.companyCode === companyCode && entry.employeeNumber === employeeNumber,
    );
    // Cópia: quem chamou pode alterar o resultado sem mudar os dados simulados
    return found ? structuredClone(found.vacation) : { status: 'not-found' };
  }

  async checkAccess(): Promise<RmAccess> {
    return { status: 'no-connection' };
  }

  async close() {}
}
