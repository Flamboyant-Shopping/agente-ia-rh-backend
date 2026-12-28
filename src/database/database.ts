import type { ConversationRepository } from './conversation.js';
import type { PublishedKnowledgeRepository } from './knowledge.js';
import { createPrismaClient } from './prisma-client.js';
import type { RecordsRepository } from './records.js';
import type { RetentionRepository } from './retention.js';

// Conexão com o PostgreSQL do agente, que guarda as conversas e os registros. Sem DATABASE_URL, ou com o banco fora do
// ar, o atendimento segue só com a memória e o arquivo de estado.

/** Primeira espera depois de uma falha; dobra a cada nova falha, até o limite */
export const FIRST_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 60_000;
/** Com o banco no ar, intervalo entre as verificações que percebem uma queda */
export const CHECK_INTERVAL_MS = 30_000;

/** O que a API usa do banco (os testes passam um cliente falso) */
export interface DatabaseClient {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>;
  $disconnect(): Promise<void>;
  conversations: ConversationRepository;
  records: RecordsRepository;
  retention: RetentionRepository;
  knowledge: PublishedKnowledgeRepository;
}

export type DatabaseClientFactory = (databaseUrl: string) => Promise<DatabaseClient>;

export interface DatabaseLogger {
  info(message: string): void;
  error(message: string): void;
}

function decodeOrKeep(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Motivo da falha numa linha, sem a URL e sem a senha (nem codificada, nem decodificada) */
export function describeError(error: unknown, databaseUrl: string): string {
  const password = /:\/\/[^:@/]*:(.*)@/.exec(databaseUrl)?.[1];
  const secrets = password ? [databaseUrl, password, decodeOrKeep(password)] : [databaseUrl];
  return secrets
    .reduce((text, secret) => text.replaceAll(secret, '***'), String(error))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Mantém a conexão com o banco. Verifica ao subir e, depois, de tempos em tempos: com falha, tenta de novo com
 * espera crescente; com sucesso, volta ao intervalo normal. Tudo em segundo plano, sem segurar o atendimento.
 * O log registra só as mudanças: conexão, queda e volta.
 */
export class DatabaseConnection {
  /** Avisado a cada verificação com sucesso, inclusive na volta de uma queda */
  onCheckOk?: () => void;
  private status: 'connecting' | 'up' | 'down' = 'connecting';
  private client: DatabaseClient | undefined;
  private retryDelayMs = FIRST_RETRY_MS;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly databaseUrl: string,
    private readonly logger: DatabaseLogger,
    private readonly createClient: DatabaseClientFactory = createPrismaClient,
  ) {}

  /** Começa a verificar, sem esperar o resultado */
  start() {
    this.running = this.check();
  }

  /** Resultado da última verificação: uma queda recente pode levar até CHECK_INTERVAL_MS para aparecer aqui */
  isAvailable(): boolean {
    return this.status === 'up' && !this.stopped;
  }

  /** Cliente para usar agora; undefined com o banco fora do ar */
  availableClient(): DatabaseClient | undefined {
    return this.isAvailable() ? this.client : undefined;
  }

  /** Espera só o resultado da primeira verificação; depois dela, não espera nada */
  async whenChecked(): Promise<void> {
    if (this.status === 'connecting') await this.running;
  }

  /** Para as tentativas, espera a que estiver em andamento e fecha as conexões. Uma falha aqui só vai para o log */
  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
    if (!this.client) return;
    try {
      await this.client.$disconnect();
      this.logger.info('[database] connection closed');
    } catch (error) {
      this.logger.error(`[database] failed to close the connection. Reason: ${describeError(error, this.databaseUrl)}`);
    }
  }

  private async check() {
    try {
      // O mesmo cliente serve depois de uma queda: o pool descarta as conexões com falha e abre outras
      this.client ??= await this.createClient(this.databaseUrl);
      if (this.stopped) return;
      await this.client.$queryRaw`SELECT 1`;
    } catch (error) {
      this.markDown(error);
      return;
    }
    this.markUp();
  }

  private markUp() {
    if (this.stopped) return;
    if (this.status === 'connecting') this.logger.info('[database] connection ok');
    if (this.status === 'down') this.logger.info('[database] connection restored');
    this.status = 'up';
    this.retryDelayMs = FIRST_RETRY_MS;
    this.schedule(CHECK_INTERVAL_MS);
    this.onCheckOk?.();
  }

  private markDown(error: unknown) {
    if (this.stopped) return;
    if (this.status !== 'down') {
      this.logger.error(
        `[database] connection failed: the API keeps running without the database and will keep retrying. Reason: ${describeError(error, this.databaseUrl)}`,
      );
    }
    this.status = 'down';
    this.schedule(this.retryDelayMs);
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, MAX_RETRY_MS);
  }

  private schedule(delayMs: number) {
    this.timer = setTimeout(() => this.start(), delayMs);
    // A verificação sozinha não mantém o processo vivo (scripts)
    this.timer.unref();
  }
}

let current: DatabaseConnection | undefined;

/** Define a conexão usada pela API; undefined quando não há DATABASE_URL */
export function setDatabase(connection: DatabaseConnection | undefined) {
  current = connection;
}

/** O banco pode ser usado agora? Sem DATABASE_URL, é sempre false */
export function isDatabaseAvailable(): boolean {
  return current?.isAvailable() ?? false;
}
