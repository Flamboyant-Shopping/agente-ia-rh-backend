import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, STARTUP_WAIT_MS } from '../src/app.js';
import {
  CHECK_INTERVAL_MS,
  DatabaseConnection,
  FIRST_RETRY_MS,
  isDatabaseAvailable,
  MAX_RETRY_MS,
  setDatabase,
  type DatabaseClient,
  type DatabaseClientFactory,
} from '../src/database/database.js';
import { envSchema } from '../src/env.js';
import { clearEmployeeControl, recordFailedAttempt } from '../src/pipeline/employee-control.js';
import type { StateStorage } from '../src/storage/storage.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { MemoryConversationRepository } from './helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from './helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from './helpers/memory-records.js';
import { MemoryRetentionRepository } from './helpers/memory-retention.js';

// Conexão com o banco, sempre com cliente falso: nenhum teste acessa um PostgreSQL de verdade

// Senha fictícia com caractere codificado (%40 = @)
const URL_WITH_PASSWORD = 'postgresql://agente_rh_app:senha%40falsa@db-falso:5432/agente_rh';

const logger = {
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};

function fakeClient() {
  const records = new MemoryRecordsRepository();
  return {
    $queryRaw: vi.fn<DatabaseClient['$queryRaw']>(async () => [{ ok: 1 }]),
    $disconnect: vi.fn<DatabaseClient['$disconnect']>(async () => {}),
    conversations: new MemoryConversationRepository(),
    records,
    retention: new MemoryRetentionRepository(records),
    knowledge: new MemoryPublishedKnowledge(),
  };
}

beforeEach(() => {
  logger.info.mockClear();
  logger.error.mockClear();
  clearEmployeeControl();
});

afterEach(() => {
  vi.useRealTimers();
  setDatabase(undefined);
  clearEmployeeControl();
});

describe('DATABASE_URL', () => {
  it('é opcional: ausente ou vazia, fica sem banco', () => {
    expect(envSchema.parse({}).DATABASE_URL).toBeUndefined();
    expect(envSchema.parse({ DATABASE_URL: ' ' }).DATABASE_URL).toBeUndefined();
    expect(envSchema.parse({ DATABASE_URL: URL_WITH_PASSWORD }).DATABASE_URL).toBe(URL_WITH_PASSWORD);
  });
});

describe('DatabaseConnection', () => {
  let client: ReturnType<typeof fakeClient>;
  let connection: DatabaseConnection;

  /** Inicia com relógio falso e espera a primeira verificação */
  async function start(createClient: DatabaseClientFactory = async () => client) {
    connection = new DatabaseConnection(URL_WITH_PASSWORD, logger, createClient);
    setDatabase(connection);
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    client = fakeClient();
  });

  afterEach(() => connection.stop());

  it('com o banco no ar, fica disponível e registra a conexão uma vez, mesmo com novas verificações', async () => {
    await start();
    expect(isDatabaseAvailable()).toBe(true);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3);
    expect(client.$queryRaw).toHaveBeenCalledTimes(4);
    expect(logger.info.mock.calls).toEqual([['[database] connection ok']]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('com o banco fora do ar na subida, tenta de novo sozinha e registra a queda e a volta uma vez cada', async () => {
    client.$queryRaw.mockRejectedValue(new Error('fora do ar'));
    await start();
    expect(isDatabaseAvailable()).toBe(false);
    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS * 3);
    expect(client.$queryRaw).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledTimes(1);

    client.$queryRaw.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS * 4);
    expect(isDatabaseAvailable()).toBe(true);
    expect(logger.info.mock.calls).toEqual([['[database] connection restored']]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('a espera entre as tentativas dobra até o limite', async () => {
    const attempts: number[] = [];
    const startedAt = Date.now();
    client.$queryRaw.mockImplementation(async () => {
      attempts.push(Date.now() - startedAt);
      throw new Error('fora do ar');
    });
    await start();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    const waits = attempts.slice(1).map((time, i) => time - attempts[i]);
    expect(waits.slice(0, 8)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, MAX_RETRY_MS, MAX_RETRY_MS]);
  });

  it('se o banco cai com a API no ar, percebe na verificação seguinte, volta sozinha e recomeça a espera do início', async () => {
    await start();
    for (let outage = 1; outage <= 2; outage++) {
      client.$queryRaw.mockRejectedValue(new Error('conexão perdida'));
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
      expect(isDatabaseAvailable()).toBe(false);
      expect(logger.error).toHaveBeenCalledTimes(outage);

      client.$queryRaw.mockResolvedValue([]);
      await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);
      expect(isDatabaseAvailable()).toBe(true);
    }
    expect(logger.info.mock.calls.flat()).toEqual([
      '[database] connection ok',
      '[database] connection restored',
      '[database] connection restored',
    ]);
  });

  it('se o cliente não puder ser criado, tenta criar de novo', async () => {
    const createClient = vi.fn(async () => client).mockRejectedValueOnce(new Error('falha ao criar'));
    await start(createClient);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('falha ao criar'));
    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS + CHECK_INTERVAL_MS);
    expect(isDatabaseAvailable()).toBe(true);
    // Uma falha e uma criação: depois, o mesmo cliente é reaproveitado
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('o erro vai para o log numa linha, sem a URL e sem a senha', async () => {
    client.$queryRaw.mockRejectedValue(new Error(`Can't reach db-falso\n  ${URL_WITH_PASSWORD} senha@falsa senha%40falsa`));
    await start();
    const [message] = logger.error.mock.calls[0];
    expect(message).toContain("Can't reach db-falso");
    expect(message).not.toContain('senha');
    expect(message).not.toContain('\n');
  });

  it('ao encerrar durante uma queda, para as tentativas e fecha a conexão', async () => {
    client.$queryRaw.mockRejectedValue(new Error('fora do ar'));
    await start();
    await connection.stop();
    await vi.advanceTimersByTimeAsync(MAX_RETRY_MS * 5);
    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(client.$disconnect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ao encerrar com uma verificação em andamento, espera por ela e não agenda outra', async () => {
    let finishQuery = () => {};
    client.$queryRaw.mockImplementation(() => new Promise<void>((resolve) => (finishQuery = resolve)));
    await start();
    const stopping = connection.stop();
    expect(client.$disconnect).not.toHaveBeenCalled();
    finishQuery();
    await stopping;
    expect(client.$disconnect).toHaveBeenCalledTimes(1);
    expect(isDatabaseAvailable()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('falha ao fechar vai para o log, sem a senha, e não impede o encerramento', async () => {
    client.$disconnect.mockRejectedValue(new Error(`falha em ${URL_WITH_PASSWORD}`));
    await start();
    await connection.stop();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('failed to close'));
    expect(logger.error.mock.calls[0][0]).not.toContain('senha');
  });
});

describe('API com banco', () => {
  it('sem DATABASE_URL, o banco fica indisponível', async () => {
    const app = await buildApp({ logger: false, armazenamento: new MemoryStateStorage() });
    expect(isDatabaseAvailable()).toBe(false);
    await app.close();
  });

  it('com um banco que não responde, espera no máximo 3 segundos e atende', async () => {
    const client = fakeClient();
    let failQuery = () => {};
    client.$queryRaw.mockImplementation(
      () => new Promise((_resolve, reject) => (failQuery = () => reject(new Error('fora do ar')))),
    );
    const startedAt = performance.now();
    const app = await buildApp({
      logger: false,
      armazenamento: new MemoryStateStorage(),
      database: { url: URL_WITH_PASSWORD, createClient: async () => client },
    });
    expect(performance.now() - startedAt).toBeLessThan(STARTUP_WAIT_MS + 2_000);
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    failQuery();
    await app.close();
    expect(client.$disconnect).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('ao encerrar, fecha a conexão só depois da última gravação do estado', async () => {
    const events: string[] = [];
    const client = fakeClient();
    client.$disconnect.mockImplementation(async () => {
      events.push('disconnected');
    });
    const storage: StateStorage = {
      load: async () => ({ perfis: {} }),
      // A conciliação da subida também grava o estado: aqui só interessa a gravação com a tentativa
      save: async ({ perfis }) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (perfis.bruno) events.push('saved');
      },
    };
    const app = await buildApp({
      logger: false,
      armazenamento: storage,
      database: { url: URL_WITH_PASSWORD, createClient: async () => client },
    });
    recordFailedAttempt('bruno');
    expect(client.$disconnect).not.toHaveBeenCalled();
    await app.close();
    expect(events).toEqual(['saved', 'disconnected']);
  });
});
