// Contrato da fonte do TOTVS RM, só para leitura. O chat só a usa por chat-source.ts, e o Claude nunca recebe nada dela.
// Um assunto novo entra com um método em RmSource, uma consulta em query-catalog.ts e a tradução das linhas dele.

/** none: desligada; simulated: pessoas fictícias; sqlserver: banco do RM */
export type RmSourceKind = 'none' | 'simulated' | 'sqlserver';

/** Assuntos consultados, para o log */
export type RmSubject = 'vacation';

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
  checkAccess(): Promise<RmAccess>;
  close(): Promise<void>;
}

/** Fonte desligada (RM_SOURCE=none) */
export class NoRmSource implements RmSource {
  readonly kind = 'none';

  async findVacationPeriods(): Promise<RmResult<VacationPeriod[]>> {
    return { status: 'unavailable', reason: 'not-configured' };
  }

  async checkAccess(): Promise<RmAccess> {
    return { status: 'no-connection' };
  }

  async close() {}
}
