import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase, type DatabaseClient } from '../src/database/database.js';
import { envSchema } from '../src/env.js';
import { clearEmployeeControl, recordFailedAttempt } from '../src/pipeline/employee-control.js';
import type { StateStorage } from '../src/storage/storage.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';

// Conexão com o banco, sempre com cliente falso: nenhum teste acessa um PostgreSQL de verdade

// Senha fictícia com caractere codificado (%40 = @)
const URL_WITH_PASSWORD = 'postgresql://agente_rh:senha%40falsa@db-falso:5432/agente_rh';

const logger = {
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};

function fakeClient() {
  return {
    $queryRaw: vi.fn<DatabaseClient['$queryRaw']>(async () => [{ ok: 1 }]),
    $disconnect: vi.fn<DatabaseClient['$disconnect']>(async () => {}),
  };
}

beforeEach(() => {
  logger.info.mockClear();
  logger.error.mockClear();
  clearEmployeeControl();
});

afterEach(() => clearEmployeeControl());

describe('DATABASE_URL', () => {
  it('é opcional: ausente ou vazia, fica sem banco', () => {
    expect(envSchema.parse({}).DATABASE_URL).toBeUndefined();
    expect(envSchema.parse({ DATABASE_URL: ' ' }).DATABASE_URL).toBeUndefined();
    expect(envSchema.parse({ DATABASE_URL: URL_WITH_PASSWORD }).DATABASE_URL).toBe(URL_WITH_PASSWORD);
  });
});

describe('connectDatabase', () => {
  it('sem DATABASE_URL, não cria cliente nem registra nada', async () => {
    const createClient = vi.fn(async () => fakeClient());
    expect(await connectDatabase(undefined, logger, createClient)).toBeUndefined();
    expect(createClient).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('com o banco no ar, testa a conexão e registra o sucesso sem a senha', async () => {
    const client = fakeClient();
    expect(await connectDatabase(URL_WITH_PASSWORD, logger, async () => client)).toBe(client);
    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls).toEqual([['[database] connection ok']]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('com o banco fora do ar, registra o erro sem a senha e devolve o cliente para ser fechado', async () => {
    const client = fakeClient();
    client.$queryRaw.mockRejectedValue(new Error(`Can't reach db-falso\n  ${URL_WITH_PASSWORD} senha@falsa senha%40falsa`));
    expect(await connectDatabase(URL_WITH_PASSWORD, logger, async () => client)).toBe(client);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [message] = logger.error.mock.calls[0];
    expect(message).toContain('connection failed');
    expect(message).toContain("Can't reach db-falso");
    expect(message).not.toContain('senha');
    expect(message).not.toContain('\n');
  });

  it('se o cliente não puder ser criado, registra o erro e segue sem banco', async () => {
    const createClient = async () => {
      throw new Error('cliente não gerado');
    };
    expect(await connectDatabase(URL_WITH_PASSWORD, logger, createClient)).toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('cliente não gerado'));
  });
});

describe('disconnectDatabase', () => {
  it('falha ao fechar vai para o log, sem a senha, e não impede o encerramento', async () => {
    const client = fakeClient();
    client.$disconnect.mockRejectedValue(new Error(`falha em ${URL_WITH_PASSWORD}`));
    await disconnectDatabase(client, URL_WITH_PASSWORD, logger);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('failed to close'));
    expect(logger.error.mock.calls[0][0]).not.toContain('senha');
  });
});

describe('API com banco', () => {
  it('responde mesmo com o banco fora do ar', async () => {
    const client = fakeClient();
    client.$queryRaw.mockRejectedValue(new Error('fora do ar'));
    const app = await buildApp({
      logger: false,
      armazenamento: new MemoryStateStorage(),
      database: { url: URL_WITH_PASSWORD, createClient: async () => client },
    });
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    await app.close();
    expect(client.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('ao encerrar, fecha a conexão só depois da última gravação do estado', async () => {
    const events: string[] = [];
    const client = fakeClient();
    client.$disconnect.mockImplementation(async () => {
      events.push('disconnected');
    });
    const storage: StateStorage = {
      load: async () => ({ perfis: {} }),
      save: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        events.push('saved');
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
