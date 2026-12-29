// Contrato da fonte do TOTVS RM, só para leitura. O chat só a usa por chat-source.ts, e o Claude nunca recebe nada dela.
// Um assunto novo entra com um método em RmSource, uma consulta em query-catalog.ts e a tradução das linhas dele.

/** none: desligada; simulated: pessoas fictícias; sqlserver: banco do RM */
export type RmSourceKind = 'none' | 'simulated' | 'sqlserver';

/** Assuntos consultados, para o log */
export type RmSubject = 'vacation' | 'benefits';

/** Motivo da falha, sem nenhum dado: pode ir para o log */
export type RmUnavailableReason =
  | 'not-configured'
  | 'connection-failed'
  | 'login-failed'
  | 'timeout'
  | 'can-write'
  | 'access-check-failed'
  | 'query-failed'
  | 'unexpected-format';

export interface RmUnavailable {
  status: 'unavailable';
  reason: RmUnavailableReason;
}

/**
 * Resultado de uma consulta. Falha do RM é unavailable, nunca um erro lançado.
 * not-found quer dizer "nenhum registro encontrado": não diz se a pessoa existe no RM.
 */
export type RmResult<T> = { status: 'ok'; data: T } | { status: 'not-found' } | RmUnavailable;

export type VacationCalculationStatus =
  | 'ok'
  | 'stale-payroll-period'
  | 'non-standard-period'
  | 'unsupported-status'
  | 'absences-to-review';

/** Período aquisitivo de férias. Datas em YYYY-MM-DD */
export interface VacationPeriod {
  startDate: string;
  endDate: string;
  isComplete: boolean;
  /** Fim da competência da folha usada no cálculo */
  referenceDate: string;
  calculationStatus: VacationCalculationStatus;
  /** Os três são null quando calculationStatus não é ok. Null não é zero: o valor não foi calculado */
  accruedDays: number | null;
  balanceDays: number | null;
  daysToSchedule: number | null;
  usedDays: number;
  scheduledDays: number;
  /** Pedidas e ainda não aprovadas */
  requestedDays: number;
}

/** Folha antiga demais para responder: sem nenhum valor */
export interface StalePayroll {
  payrollStatus: 'stale';
  payrollYear: number;
  payrollMonth: number;
}

/** Benefícios da última folha paga. Valores em reais; null quando não há lançamento do benefício nela */
export interface RecentPayroll {
  payrollStatus: 'recent';
  payrollYear: number;
  /** 1 a 12 */
  payrollMonth: number;
  /** YYYY-MM-DD */
  paymentDate: string;
  /** Vale alimentação (mercado) */
  foodAllowance: number | null;
  /** Vale refeição (restaurante) */
  mealAllowance: number | null;
  /** Vale transporte entregue */
  transportAllowance: number | null;
  transportDeduction: number | null;
  dentalPlanOwn: number | null;
  dentalPlanDependents: number | null;
  /** Assiduidade. isSalaryLinked: o valor permite calcular o salário, e uma trava futura pode precisar separá-lo */
  attendanceBonus: { amount: number; isSalaryLinked: true } | null;
  /** Só se consta na folha: o valor não sai da tradução das linhas */
  hasLifeInsurance: boolean;
}

export type PayrollBenefits = RecentPayroll | StalePayroll;

export interface EmployeeKey {
  /** Coligada */
  companyCode: number;
  /** Chapa, em texto, com os zeros à esquerda */
  employeeNumber: string;
}

/** Situação do acesso, para o comando rm:check */
export type RmAccess =
  | { status: 'read-only'; databaseName: string }
  | { status: 'can-write'; databaseName: string }
  /** Fonte sem conexão com banco */
  | { status: 'no-connection' }
  | RmUnavailable;

export interface RmSource {
  readonly kind: RmSourceKind;
  /** Períodos do mais antigo para o mais novo */
  findVacationPeriods(key: EmployeeKey): Promise<RmResult<VacationPeriod[]>>;
  /** not-found: não há folha, ou a última não tem nenhum dos benefícios consultados. A consulta não diferencia os dois */
  findBenefits(key: EmployeeKey): Promise<RmResult<PayrollBenefits>>;
  checkAccess(): Promise<RmAccess>;
  close(): Promise<void>;
}

/** Fonte desligada (RM_SOURCE=none) */
export class NoRmSource implements RmSource {
  readonly kind = 'none';

  async findVacationPeriods(): Promise<RmResult<VacationPeriod[]>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findBenefits(): Promise<RmResult<PayrollBenefits>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async checkAccess(): Promise<RmAccess> {
    return { status: 'no-connection' };
  }

  async close() {}
}
