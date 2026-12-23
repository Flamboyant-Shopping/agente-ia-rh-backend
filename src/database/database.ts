import { createPrismaClient } from './prisma-client.js';

// Conexão com o PostgreSQL do agente. Nenhuma funcionalidade usa o banco ainda: a API só testa a conexão ao subir
// e a fecha ao encerrar. Sem DATABASE_URL, ou com o banco fora do ar, tudo segue com o arquivo de estado.

/** Parte do cliente do Prisma usada aqui (os testes passam um cliente falso) */
export interface DatabaseClient {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>;
  $disconnect(): Promise<void>;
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
function describeError(error: unknown, databaseUrl: string): string {
  const password = /:\/\/[^:@/]*:(.*)@/.exec(databaseUrl)?.[1];
  const secrets = password ? [databaseUrl, password, decodeOrKeep(password)] : [databaseUrl];
  return secrets
    .reduce((text, secret) => text.replaceAll(secret, '***'), String(error))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cria o cliente e testa a conexão, com o resultado no log. A falha não derruba a API; o cliente é devolvido mesmo
 * assim, para ser fechado ao encerrar. Sem DATABASE_URL, devolve undefined e não registra nada.
 */
export async function connectDatabase(
  databaseUrl: string | undefined,
  logger: DatabaseLogger,
  createClient: DatabaseClientFactory = createPrismaClient,
): Promise<DatabaseClient | undefined> {
  if (!databaseUrl) return undefined;
  let client: DatabaseClient | undefined;
  try {
    client = await createClient(databaseUrl);
    await client.$queryRaw`SELECT 1`;
    logger.info('[database] connection ok');
  } catch (error) {
    logger.error(
      `[database] connection failed: the API keeps running without the database. Reason: ${describeError(error, databaseUrl)}`,
    );
  }
  return client;
}

/** Fecha as conexões; uma falha aqui só vai para o log, para não impedir o encerramento */
export async function disconnectDatabase(client: DatabaseClient, databaseUrl: string, logger: DatabaseLogger) {
  try {
    await client.$disconnect();
    logger.info('[database] connection closed');
  } catch (error) {
    logger.error(`[database] failed to close the connection. Reason: ${describeError(error, databaseUrl)}`);
  }
}
