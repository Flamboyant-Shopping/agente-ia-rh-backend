import type { ContractType, Level } from '../domain/types.js';

// Contrato da fonte do TOTVS RM, só para leitura. O chat só a usa por chat-source.ts, e o Claude nunca recebe nada dela.
// Um assunto novo entra com um método em RmSource, uma consulta em query-catalog.ts e a tradução das linhas dele.

/** none: desligada; simulated: pessoas fictícias; sqlserver: banco do RM */
export type RmSourceKind = 'none' | 'simulated' | 'sqlserver';

/** Assuntos com os dados da pessoa */
export type RmDataSubject = 'vacation' | 'benefits' | 'payment' | 'thirteenth-salary';

/** Tudo o que é consultado, para o log. registration: o celular está no cadastro; identity: os dados conferem */
export type RmSubject = RmDataSubject | 'registration' | 'identity';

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

/** Valor que mostra o salário ou permite calculá-lo: uma trava futura pode precisar separá-lo */
export interface SalaryLinkedAmount {
  amount: number;
  isSalaryLinked: true;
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
  /** Assiduidade */
  attendanceBonus: SalaryLinkedAmount | null;
  /** Só se consta na folha: o valor não sai da tradução das linhas */
  hasLifeInsurance: boolean;
}

export type PayrollBenefits = RecentPayroll | StalePayroll;

/** Totais da folha */
export interface PayrollTotals {
  credits: number;
  deductions: number;
  net: number;
  isSalaryLinked: true;
}

/** Última folha paga. Null: não dá para mostrar o valor com segurança. Null não é zero */
export interface RecentPaymentPayroll {
  payrollStatus: 'recent';
  payrollYear: number;
  /** 1 a 12 */
  payrollMonth: number;
  /** YYYY-MM-DD */
  paymentDate: string;
  /** Null também quando créditos menos descontos não dá o valor líquido */
  totals: PayrollTotals | null;
  inss: SalaryLinkedAmount | null;
  incomeTax: SalaryLinkedAmount | null;
  /** Depósito do mês, pago pela empresa. O saldo não está no RM */
  fgtsDeposit: SalaryLinkedAmount | null;
}

/** Pagamento e cadastro da pessoa. Agência e conta nunca são consultadas */
export interface PaymentData {
  /** YYYY-MM-DD */
  admissionDate: string | null;
  /** Salário do cadastro, só de quem recebe por mês. Null: não dá para mostrar com segurança */
  salary: SalaryLinkedAmount | null;
  bank: { name: string; isSalaryLinked: true } | null;
  /** Null quando não há nenhuma folha paga. O cadastro vale nos três casos */
  payroll: RecentPaymentPayroll | StalePayroll | null;
}

/** Parcela paga do 13º, já com os descontos */
export interface ThirteenthInstallment {
  net: SalaryLinkedAmount;
  /** YYYY-MM-DD */
  paymentDate: string;
}

/** 13º do ano mais recente que tem pagamento. Só o que já foi pago: nada é calculado nem estimado */
export interface ThirteenthSalary {
  year: number;
  /** Null: não dá para mostrar com segurança. Parcela null: sem pagamento em novembro ou dezembro */
  installments: { first: ThirteenthInstallment | null; second: ThirteenthInstallment | null } | null;
}

export interface EmployeeKey {
  /** Coligada */
  companyCode: number;
  /** Chapa, em texto, com os zeros à esquerda */
  employeeNumber: string;
}

/** Celular (phone.ts) */
export interface PhoneKey {
  areaCode: string;
  /** Os 8 últimos dígitos, sem o 9 da frente */
  lastDigits: string;
}

/** Celular e dados da confirmação */
export interface IdentityKey extends PhoneKey {
  /** YYYY-MM-DD */
  birthDate: string;
  /** 3 primeiros dígitos do CPF */
  cpfPrefix: string;
}

/** Vínculo ativo de quem confirmou os dados. Fica só em memória: nada daqui vai para banco, log ou API */
export interface EmploymentLink extends EmployeeKey {
  /** Código da pessoa: igual em todos os vínculos dela */
  personCode: string;
  name: string;
  /** Null: não definido (employee-profile.ts) */
  contractType: ContractType | null;
  level: Level | null;
  jobTitle: string | null;
  department: string | null;
  companyName: string | null;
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
  /** Quantidade de vínculos ativos com o celular. not-found: nenhum */
  findRegistration(phone: PhoneKey): Promise<RmResult<number>>;
  /** Vínculos ativos com o celular, o nascimento e os dígitos do CPF. not-found: os dados não conferem */
  findEmploymentLinks(identity: IdentityKey): Promise<RmResult<EmploymentLink[]>>;
  /** Períodos do mais antigo para o mais novo */
  findVacationPeriods(key: EmployeeKey): Promise<RmResult<VacationPeriod[]>>;
  /** not-found: não há folha, ou a última não tem nenhum dos benefícios consultados. A consulta não diferencia os dois */
  findBenefits(key: EmployeeKey): Promise<RmResult<PayrollBenefits>>;
  findPayment(key: EmployeeKey): Promise<RmResult<PaymentData>>;
  /** not-found: nenhuma parcela paga neste ano nem no anterior */
  findThirteenthSalary(key: EmployeeKey): Promise<RmResult<ThirteenthSalary>>;
  checkAccess(): Promise<RmAccess>;
  close(): Promise<void>;
}

/** Fonte desligada (RM_SOURCE=none) */
export class NoRmSource implements RmSource {
  readonly kind = 'none';

  async findRegistration(): Promise<RmResult<number>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findEmploymentLinks(): Promise<RmResult<EmploymentLink[]>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findVacationPeriods(): Promise<RmResult<VacationPeriod[]>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findBenefits(): Promise<RmResult<PayrollBenefits>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findPayment(): Promise<RmResult<PaymentData>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async findThirteenthSalary(): Promise<RmResult<ThirteenthSalary>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async checkAccess(): Promise<RmAccess> {
    return { status: 'no-connection' };
  }

  async close() {}
}
