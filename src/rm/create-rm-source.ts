import type { env } from '../env.js';
import type { RmConnectionFactory } from './rm-connection.js';
import { NoRmSource, type RmSource } from './rm-source.js';
import { SimulatedRmSource } from './simulated-source.js';
import { SqlServerRmSource } from './sqlserver-source.js';

export type RmEnv = Pick<
  typeof env,
  | 'RM_SOURCE'
  | 'RM_DB_HOST'
  | 'RM_DB_PORT'
  | 'RM_DB_NAME'
  | 'RM_DB_USER'
  | 'RM_DB_PASSWORD'
  | 'RM_DB_ENCRYPT'
  | 'RM_DB_TRUST_SERVER_CERTIFICATE'
  | 'RM_TIMEOUT_MS'
>;

/** Fonte escolhida por RM_SOURCE. Não abre conexão: a do SQL Server só abre no primeiro uso */
export function createRmSource(settings: RmEnv, connect?: RmConnectionFactory): RmSource {
  if (settings.RM_SOURCE === 'none') return new NoRmSource();
  if (settings.RM_SOURCE === 'simulated') return new SimulatedRmSource();
  const { RM_DB_HOST: host, RM_DB_NAME: database, RM_DB_USER: user, RM_DB_PASSWORD: password } = settings;
  // O env.ts já recusou a subida neste caso, com o nome da variável
  if (!host || !database || !user || !password) throw new Error('RM_SOURCE=sqlserver without the database settings');
  return new SqlServerRmSource(
    {
      host,
      port: settings.RM_DB_PORT,
      database,
      user,
      password,
      encrypt: settings.RM_DB_ENCRYPT,
      trustServerCertificate: settings.RM_DB_TRUST_SERVER_CERTIFICATE,
      timeoutMs: settings.RM_TIMEOUT_MS,
    },
    connect,
  );
}
