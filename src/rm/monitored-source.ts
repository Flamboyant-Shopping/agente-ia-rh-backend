import type {
  EmployeeKey,
  EmploymentLink,
  IdentityKey,
  PaymentData,
  PayrollBenefits,
  PhoneKey,
  RmAccess,
  RmResult,
  RmSource,
  RmSourceKind,
  RmSubject,
  RmUnavailableReason,
  ThirteenthSalary,
  VacationPeriod,
} from './rm-source.js';

/** O que o log de uma consulta pode ter: nunca chapa, nome, datas, saldos, valores, SQL, servidor, usuário ou senha */
export interface RmLogFields {
  subject: RmSubject;
  outcome: RmResult<unknown>['status'];
  reason?: RmUnavailableReason;
  durationMs: number;
}

export interface RmLogger {
  info(fields: RmLogFields, message: string): void;
  warn(fields: RmLogFields, message: string): void;
}

/** Situação para o /api/health */
export interface RmStatus {
  source: RmSourceKind;
  /** null antes da primeira consulta. "Nenhum registro encontrado" é consulta que deu certo */
  lastQueryOk: boolean | null;
}

/** Fonte usada pela API: registra cada consulta no log e guarda só se a última deu certo, nunca a resposta */
export class MonitoredRmSource implements RmSource {
  readonly kind: RmSourceKind;
  private lastQueryOk: boolean | null = null;

  constructor(
    private readonly source: RmSource,
    private readonly logger: RmLogger,
  ) {
    this.kind = source.kind;
  }

  status(): RmStatus {
    return { source: this.kind, lastQueryOk: this.lastQueryOk };
  }

  /** O log não tem o celular nem quantos vínculos foram encontrados */
  findRegistration(phone: PhoneKey): Promise<RmResult<number>> {
    return this.monitor('registration', () => this.source.findRegistration(phone));
  }

  findEmploymentLinks(identity: IdentityKey): Promise<RmResult<EmploymentLink[]>> {
    return this.monitor('identity', () => this.source.findEmploymentLinks(identity));
  }

  findVacationPeriods(key: EmployeeKey): Promise<RmResult<VacationPeriod[]>> {
    return this.monitor('vacation', () => this.source.findVacationPeriods(key));
  }

  /** O log não diz qual benefício foi perguntado */
  findBenefits(key: EmployeeKey): Promise<RmResult<PayrollBenefits>> {
    return this.monitor('benefits', () => this.source.findBenefits(key));
  }

  /** O log não diz se a pergunta foi sobre salário, descontos, banco ou admissão */
  findPayment(key: EmployeeKey): Promise<RmResult<PaymentData>> {
    return this.monitor('payment', () => this.source.findPayment(key));
  }

  findThirteenthSalary(key: EmployeeKey): Promise<RmResult<ThirteenthSalary>> {
    return this.monitor('thirteenth-salary', () => this.source.findThirteenthSalary(key));
  }

  checkAccess(): Promise<RmAccess> {
    return this.source.checkAccess();
  }

  close(): Promise<void> {
    return this.source.close();
  }

  private async monitor<T>(subject: RmSubject, run: () => Promise<RmResult<T>>): Promise<RmResult<T>> {
    const startedAt = performance.now();
    // As fontes não lançam erro. Se uma lançar, por defeito, quem chamou não recebe, e o erro não vai para o log
    const result = await run().catch((): RmResult<T> => ({ status: 'unavailable', reason: 'query-failed' }));
    const durationMs = Math.round(performance.now() - startedAt);
    this.lastQueryOk = result.status !== 'unavailable';
    if (result.status === 'unavailable') {
      this.logger.warn({ subject, outcome: result.status, reason: result.reason, durationMs }, '[rm] query failed');
    } else {
      this.logger.info({ subject, outcome: result.status, durationMs }, '[rm] query finished');
    }
    return result;
  }
}

let current: MonitoredRmSource | undefined;

/** Define a fonte usada pela API */
export function setRmSource(source: MonitoredRmSource | undefined) {
  current = source;
}

/** Só para chat-source.ts, que decide se o chat pode usar a fonte */
export function currentRmSource(): RmSource | undefined {
  return current;
}

/** Não consulta o RM */
export function rmStatus(): RmStatus {
  return current?.status() ?? { source: 'none', lastQueryOk: null };
}
