import type { config as MssqlConfig } from 'mssql';
import { RM_QUERIES, type CatalogQuery, type ParameterType, type RmQueryName, type RmQueryValues } from './query-catalog.js';
import type { RmUnavailableReason } from './rm-source.js';

// Único lugar que usa a biblioteca mssql.

export const MAX_CONNECTIONS = 4;
/**
 * Folga da espera por uma conexão do pool sobre o tempo de abrir uma: sem ela, uma queda da rede apareceria como tempo
 * esgotado, e não como falha de conexão
 */
const ACQUIRE_MARGIN_MS = 500;

export interface SqlServerSettings {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  /** Vale para abrir a conexão e para cada consulta */
  timeoutMs: number;
}

/** Pool aberto. Só roda consultas do catálogo, pelo nome (os testes passam um falso) */
export interface RmConnection {
  run<Name extends RmQueryName>(name: Name, values: RmQueryValues<Name>): Promise<unknown[]>;
  close(): Promise<void>;
}

export type RmConnectionFactory = (settings: SqlServerSettings) => Promise<RmConnection>;

type FailureReason = Extract<RmUnavailableReason, 'connection-failed' | 'login-failed' | 'timeout' | 'query-failed'>;

/** Falha do driver só com o motivo: a mensagem original pode ter o servidor, o usuário e os valores da consulta */
export class RmConnectionError extends Error {
  override readonly name = 'RmConnectionError';

  constructor(readonly reason: FailureReason) {
    super(reason);
  }
}

/** Motivo de um erro do mssql. Na dúvida, falha de conexão: descarta o pool e espera antes de tentar de novo */
export function failureReason(error: unknown): FailureReason {
  if (!(error instanceof Error)) return 'connection-failed';
  const { code, number } = error as { code?: unknown; number?: unknown };
  if (code === 'ELOGIN') return 'login-failed';
  // Todas as conexões do pool ocupadas (o erro do tarn não tem código nem name próprio)
  if (error.constructor.name === 'TimeoutError') return 'timeout';
  if (error.name !== 'RequestError') return 'connection-failed';
  if (code === 'ETIMEOUT') return 'timeout';
  if (code === 'EPARAM') return 'query-failed';
  // Conexão perdida no meio da consulta também chega como EREQUEST, mas sem o número de erro do SQL Server
  return code === 'EREQUEST' && typeof number === 'number' ? 'query-failed' : 'connection-failed';
}

function toMssqlConfig(settings: SqlServerSettings): MssqlConfig {
  return {
    server: settings.host,
    port: settings.port,
    database: settings.database,
    user: settings.user,
    password: settings.password,
    connectionTimeout: settings.timeoutMs,
    requestTimeout: settings.timeoutMs,
    pool: { max: MAX_CONNECTIONS, min: 0, acquireTimeoutMillis: settings.timeoutMs + ACQUIRE_MARGIN_MS },
    options: {
      encrypt: settings.encrypt,
      trustServerCertificate: settings.trustServerCertificate,
      // As datas chegam como meia-noite em UTC: sql-day.ts depende disto
      useUTC: true,
    },
  };
}

/** Com useUTC, o dia que o driver envia é o da meia-noite em UTC: não muda com o fuso do servidor */
const toDriverValue = (type: ParameterType, value: unknown) =>
  type === 'date' ? new Date(`${String(value)}T00:00:00.000Z`) : value;

/** Abre o pool. Toda falha, aqui e nas consultas, sai como RmConnectionError */
export const connectSqlServer: RmConnectionFactory = async (settings) => {
  try {
    // Só carrega a biblioteca com a fonte em uso
    const { default: sql } = await import('mssql');
    const pool = new sql.ConnectionPool(toMssqlConfig(settings));
    // Sem quem escute, um erro solto do pool derrubaria a API. A próxima consulta percebe a falha
    pool.on('error', () => {});
    await pool.connect();
    return {
      async run(name, values) {
        try {
          const query: CatalogQuery = RM_QUERIES[name];
          const valueByParameter = values as unknown as Record<string, unknown>;
          const request = pool.request();
          for (const [parameter, type] of Object.entries(query.parameters)) {
            const sqlType = type === 'int' ? sql.Int : type === 'date' ? sql.Date : sql.VarChar(16);
            request.input(parameter, sqlType, toDriverValue(type, valueByParameter[parameter]));
          }
          const { recordset } = await request.query<unknown>(query.text);
          return [...recordset];
        } catch (error) {
          throw new RmConnectionError(failureReason(error));
        }
      },
      async close() {
        await pool.close();
      },
    };
  } catch (error) {
    throw new RmConnectionError(failureReason(error));
  }
};
