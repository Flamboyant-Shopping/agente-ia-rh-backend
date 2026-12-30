import { z } from 'zod';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import { toPayrollBenefits } from './benefit-rows.js';
import { toEmploymentLinks, toRegistrationCount } from './identity-rows.js';
import { toPaymentData } from './payment-rows.js';
import { ACCESS_CHECK_ROWS, WRITE_PERMISSIONS, type RmQueryName, type RmQueryValues } from './query-catalog.js';
import {
  connectSqlServer,
  RmConnectionError,
  type RmConnection,
  type RmConnectionFactory,
  type SqlServerSettings,
} from './rm-connection.js';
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
  RmUnavailableReason,
  ThirteenthSalary,
  VacationPeriod,
} from './rm-source.js';
import { toThirteenthSalary } from './thirteenth-rows.js';
import { toVacationPeriods } from './vacation-rows.js';

/** Espera depois de uma falha de conexão ou de um acesso recusado, antes de abrir outro pool */
export const RETRY_DELAY_MS = 30_000;
const MAX_EMPLOYEE_NUMBER_LENGTH = 16;
const MAX_INT = 2_147_483_647;

/** Pool aberto com o acesso já conferido */
interface OpenSession {
  ready: true;
  connection: RmConnection;
  databaseName: string;
}

/** Sem pool até retryAt */
interface BlockedSession {
  ready: false;
  reason: RmUnavailableReason;
  /** Só quando o banco respondeu e o usuário pode gravar */
  databaseName?: string;
  retryAt: number;
}

type Session = OpenSession | BlockedSession;

const accessRowsSchema = z
  .array(
    z.object({
      DATABASE_NAME: z.string().min(1),
      RESULT: z.union([z.literal(0), z.literal(1), z.null()]),
    }),
  )
  .min(1);

const accessCheckValues: RmQueryValues<'accessCheck'> = {
  permission1: WRITE_PERMISSIONS[0],
  permission2: WRITE_PERMISSIONS[1],
  permission3: WRITE_PERMISSIONS[2],
  permission4: WRITE_PERMISSIONS[3],
  permission5: WRITE_PERMISSIONS[4],
};

const blocked = (reason: RmUnavailableReason, databaseName?: string): BlockedSession => ({
  ready: false,
  reason,
  databaseName,
  retryAt: Date.now() + RETRY_DELAY_MS,
});

const reasonOf = (error: unknown): RmUnavailableReason =>
  error instanceof RmConnectionError ? error.reason : 'connection-failed';

/** Chapa que não cabe no parâmetro seria cortada pelo banco e poderia achar outra pessoa */
function isSearchable({ companyCode, employeeNumber }: EmployeeKey): boolean {
  return (
    Number.isInteger(companyCode) &&
    companyCode >= 0 &&
    companyCode <= MAX_INT &&
    employeeNumber.trim() !== '' &&
    employeeNumber.length <= MAX_EMPLOYEE_NUMBER_LENGTH
  );
}

/**
 * RM no SQL Server. O pool abre no primeiro uso, e cada pool novo só atende depois de a conferência mostrar que o usuário
 * não pode gravar. Consultas simultâneas esperam a mesma abertura. Nenhum método lança erro.
 */
export class SqlServerRmSource implements RmSource {
  readonly kind = 'sqlserver';
  private session: Promise<Session> | undefined;
  private active: OpenSession | undefined;
  /** Fechamento de um pool descartado, para o encerramento esperar */
  private closing: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly settings: SqlServerSettings,
    private readonly connect: RmConnectionFactory = connectSqlServer,
  ) {}

  async findRegistration({ areaCode, lastDigits }: PhoneKey): Promise<RmResult<number>> {
    const result = await this.query('registration', { areaCode, lastDigits }, toRegistrationCount);
    // A consulta conta: sempre vem uma linha
    return result.status === 'ok' && result.data === 0 ? { status: 'not-found' } : result;
  }

  async findEmploymentLinks({ areaCode, lastDigits, birthDate, cpfPrefix }: IdentityKey): Promise<RmResult<EmploymentLink[]>> {
    return this.query('employmentLinks', { areaCode, lastDigits, birthDate, cpfPrefix }, toEmploymentLinks);
  }

  async findVacationPeriods(key: EmployeeKey): Promise<RmResult<VacationPeriod[]>> {
    if (!isSearchable(key)) return { status: 'not-found' };
    const { companyCode, employeeNumber } = key;
    return this.query('vacationPeriods', { companyCode, employeeNumber }, toVacationPeriods);
  }

  async findBenefits(key: EmployeeKey): Promise<RmResult<PayrollBenefits>> {
    if (!isSearchable(key)) return { status: 'not-found' };
    const { companyCode, employeeNumber } = key;
    const today = dayInSaoPaulo(new Date());
    return this.query('benefits', { companyCode, employeeNumber }, (rows) => toPayrollBenefits(rows, today));
  }

  async findPayment(key: EmployeeKey): Promise<RmResult<PaymentData>> {
    if (!isSearchable(key)) return { status: 'not-found' };
    const { companyCode, employeeNumber } = key;
    const today = dayInSaoPaulo(new Date());
    return this.query('payment', { companyCode, employeeNumber }, (rows) => toPaymentData(rows, today));
  }

  async findThirteenthSalary(key: EmployeeKey): Promise<RmResult<ThirteenthSalary>> {
    if (!isSearchable(key)) return { status: 'not-found' };
    const { companyCode, employeeNumber } = key;
    return this.query('thirteenthSalary', { companyCode, employeeNumber }, toThirteenthSalary);
  }

  async checkAccess(): Promise<RmAccess> {
    const session = await this.currentSession();
    if (session.ready) return { status: 'read-only', databaseName: session.databaseName };
    if (session.reason === 'can-write' && session.databaseName) {
      return { status: 'can-write', databaseName: session.databaseName };
    }
    return { status: 'unavailable', reason: session.reason };
  }

  async close() {
    this.closed = true;
    // Uma abertura em andamento termina antes: o driver não fecha um pool que ainda está conectando
    const session = await this.session;
    this.session = undefined;
    this.active = undefined;
    if (session?.ready) await this.closeQuietly(session.connection);
    await this.closing;
  }

  /** Consulta do catálogo com a tradução das linhas dela, que devolve undefined para formato inesperado */
  private async query<Name extends RmQueryName, T>(
    name: Name,
    values: RmQueryValues<Name>,
    translate: (rows: unknown[]) => T | undefined,
  ): Promise<RmResult<T>> {
    const session = await this.currentSession();
    if (!session.ready) return { status: 'unavailable', reason: session.reason };
    let rows: unknown[];
    try {
      rows = await session.connection.run(name, values);
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === 'connection-failed' || reason === 'login-failed') this.discard(session, reason);
      return { status: 'unavailable', reason };
    }
    if (rows.length === 0) return { status: 'not-found' };
    const data = translate(rows);
    return data === undefined ? { status: 'unavailable', reason: 'unexpected-format' } : { status: 'ok', data };
  }

  /** Pool em uso, a abertura em andamento ou o motivo da espera. Passada a espera, só o primeiro a chegar abre de novo */
  private async currentSession(): Promise<Session> {
    this.session ??= this.open();
    const pending = this.session;
    const session = await pending;
    if (session.ready || this.closed || Date.now() < session.retryAt) return session;
    if (this.session === pending) this.session = undefined;
    return this.currentSession();
  }

  private async open(): Promise<Session> {
    if (this.closed) return blocked('connection-failed');
    let connection: RmConnection;
    try {
      connection = await this.connect(this.settings);
    } catch (error) {
      const reason = reasonOf(error);
      return blocked(reason === 'login-failed' ? reason : 'connection-failed');
    }
    const access = await this.readAccess(connection);
    if (access.status === 'read-only') {
      this.active = { ready: true, connection, databaseName: access.databaseName };
      return this.active;
    }
    this.closing = this.closeQuietly(connection);
    return access.status === 'can-write' ? blocked('can-write', access.databaseName) : blocked('access-check-failed');
  }

  /** Só é read-only com todas as respostas presentes e negativas: qualquer dúvida é falha da conferência */
  private async readAccess(
    connection: RmConnection,
  ): Promise<{ status: 'read-only' | 'can-write'; databaseName: string } | { status: 'failed' }> {
    let rows: unknown[];
    try {
      rows = await connection.run('accessCheck', accessCheckValues);
    } catch {
      return { status: 'failed' };
    }
    const parsed = accessRowsSchema.safeParse(rows);
    if (!parsed.success) return { status: 'failed' };
    const databaseName = parsed.data[0]!.DATABASE_NAME;
    if (parsed.data.some(({ RESULT }) => RESULT === 1)) return { status: 'can-write', databaseName };
    const isComplete = parsed.data.length === ACCESS_CHECK_ROWS && parsed.data.every(({ RESULT }) => RESULT === 0);
    return isComplete ? { status: 'read-only', databaseName } : { status: 'failed' };
  }

  /** Conexão perdida. De várias consultas que falham juntas, só a primeira descarta o pool */
  private discard(session: OpenSession, reason: RmUnavailableReason) {
    if (this.active !== session) return;
    this.active = undefined;
    this.session = Promise.resolve(blocked(reason));
    this.closing = this.closeQuietly(session.connection);
  }

  private async closeQuietly(connection: RmConnection) {
    try {
      await connection.close();
    } catch {
      // Já não será usada, e o erro do driver pode citar o servidor
    }
  }
}
