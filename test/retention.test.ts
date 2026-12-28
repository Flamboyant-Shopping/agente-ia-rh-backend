import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ConversationState } from '../src/database/conversation.js';
import { PrismaRetentionRepository } from '../src/database/prisma-retention-repository.js';
import { RETENTION_TABLES } from '../src/database/retention.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  clearEmployeeControl,
  exportEmployeeControl,
  isLocked,
  restoreEmployeeControl,
} from '../src/pipeline/employee-control.js';
import { clearRecords, listAlerts, listGaps, restoreRecords } from '../src/pipeline/records.js';
import { clearSessions, getOrCreateSession, getSession, restoreSession } from '../src/pipeline/sessions.js';
import { ConversationMemory } from '../src/rag/memory.js';
import {
  assertSafeCutoff,
  cutoffsFor,
  isConversationExpired,
  MIN_RETENTION_DAYS,
  parseRetentionPolicy,
  type RetentionEnv,
} from '../src/retention/policy.js';
import { BATCH_SIZE, RetentionJob, RETRY_DELAY_MS } from '../src/retention/retention-job.js';
import { NOT_STORED_TEXT } from '../src/security/storable-text.js';
import { FileStateStorage } from '../src/storage/file-storage.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { MemoryConversationRepository } from './helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from './helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from './helpers/memory-records.js';
import { MemoryRetentionRepository } from './helpers/memory-retention.js';

// Exclusão por prazo, com o banco em memória:
// - prazos: ausente, vazio, zero ou errado não exclui nada
// - simulação não muda nada; exclusão respeita o limite de cada prazo, a ordem e os lotes
// - conversa em uso, com atendente, antiga ainda aberta e bloqueio ativo
// - horário, API desligada, banco fora do ar e falha no meio
// - memória, arquivo de estado, log e /api/health
// - docker-compose.yml e scripts/backup.sh

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 28/12/2026 12:00 em Brasília
const NOON = new Date('2026-12-28T15:00:00Z');
const SECRET = 'texto do colaborador';

const ENV: Required<RetentionEnv> = {
  RETENTION_MODE: 'delete',
  RETENTION_CONVERSATIONS_DAYS: '90',
  RETENTION_GAPS_DAYS: '180',
  RETENTION_ALERTS_DAYS: '180',
  RETENTION_ATTEMPTS_DAYS: '30',
  RETENTION_LLM_USAGE_DAYS: '365',
};

let tables: MemoryConversationRepository;
let records: MemoryRecordsRepository;
let retention: MemoryRetentionRepository;
let databaseUp: boolean;
const logger = {
  info: vi.fn<(fields: object, message: string) => void>(),
  error: vi.fn<(fields: object, message: string) => void>(),
};

const daysAgo = (days: number) => new Date(NOON.getTime() - days * DAY);

function createJob(changes: RetentionEnv = {}, options: { reconciled?: () => boolean } = {}) {
  return new RetentionJob({
    policy: parseRetentionPolicy({ ...ENV, ...changes }),
    repository: () => (databaseUp ? retention : undefined),
    isStateReconciled: options.reconciled ?? (() => true),
    logger,
  });
}

const turn = { question: SECRET, replies: ['resposta'] };

/** Conversa com uma mensagem em cada idade (em dias); a última define a última mensagem */
function storeConversation(ages: number[], status: 'bot' | 'human_agent' | 'closed' = 'bot'): string {
  const id = randomUUID();
  const state: ConversationState = {
    version: 1,
    sessionState: status === 'human_agent' ? 'with-human-agent' : 'verified',
    verificationRequested: true,
    needsReverification: false,
    returnToHumanAgent: false,
    consecutiveUncertain: 0,
    pendingQuestions: [SECRET],
    history: [turn],
    memory: [turn],
    lastAnswer: { topic: 'tema', usedItemIds: [], confidence: 1 },
  };
  tables.conversations.set(id, {
    id,
    employeeId: 'bruno',
    channel: 'simulator',
    status,
    state,
    summary: SECRET,
    createdAt: daysAgo(ages[0]),
    lastMessageAt: daysAgo(ages[ages.length - 1]),
  });
  for (const age of ages) {
    tables.messages.push({
      id: randomUUID(),
      conversationId: id,
      author: 'employee',
      text: SECRET,
      layer: 6,
      topic: null,
      createdAt: daysAgo(age),
    });
  }
  return id;
}

function storeGap(age: number) {
  const gap = { id: randomUUID(), employeeId: 'bruno', question: SECRET, createdAt: daysAgo(age) };
  tables.gaps.push({ ...gap, conversationId: randomUUID() });
  return gap;
}

function storeAttempts(employeeId: string, age: number, lockedUntil: Date | null = null) {
  records.attempts.set(employeeId, { employeeId, failedAttempts: 2, lockedUntil, updatedAt: daysAgo(age) });
}

const lastFields = () => logger.info.mock.calls.at(-1)?.[0];

function forgetMemory() {
  clearSessions();
  clearRecords();
  clearEmployeeControl();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  vi.clearAllMocks();
  forgetMemory();
  tables = new MemoryConversationRepository();
  records = new MemoryRecordsRepository(tables);
  retention = new MemoryRetentionRepository(records);
  databaseUp = true;
});

afterEach(() => {
  forgetMemory();
  vi.useRealTimers();
});

describe('prazos', () => {
  it('configuração completa', () => {
    expect(parseRetentionPolicy(ENV)).toEqual({
      mode: 'delete',
      days: { conversations: 90, gaps: 180, alerts: 180, attempts: 30, llmUsage: 365 },
      invalid: [],
    });
  });

  it.each([undefined, '', ' ', '0', '-90', '29', '9.5', '1e3', '90 dias', 'NaN', 'Infinity', '3651', '99999'])(
    'prazo "%s" para a exclusão de todas as tabelas e aparece no erro só pelo nome da variável',
    async (value) => {
      const env = { ...ENV, RETENTION_CONVERSATIONS_DAYS: value };
      expect(parseRetentionPolicy(env)).toEqual({ mode: 'delete', days: null, invalid: ['RETENTION_CONVERSATIONS_DAYS'] });
      storeGap(1000);
      const job = createJob(env);
      job.logConfiguration();
      await job.tick();
      expect(tables.gaps).toHaveLength(1);
      expect(retention.calls).toEqual([]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error.mock.calls[0][0]).toEqual({ variables: ['RETENTION_CONVERSATIONS_DAYS'] });
      expect(job.status()).toMatchObject({ configInvalid: true, lastCompletedAt: null });
    },
  );

  it.each([undefined, '', 'DELETE', 'true'])('modo "%s" não é aceito', (mode) => {
    expect(parseRetentionPolicy({ ...ENV, RETENTION_MODE: mode })).toEqual({ mode: null, days: null, invalid: ['RETENTION_MODE'] });
  });

  it('desligada não exige os prazos', () => {
    expect(parseRetentionPolicy({ RETENTION_MODE: 'off' })).toEqual({ mode: 'off', days: null, invalid: [] });
  });

  it('segunda barreira: data limite dentro do prazo mínimo, ou inválida, é recusada', async () => {
    expect(() => assertSafeCutoff('gaps', daysAgo(MIN_RETENTION_DAYS.gaps))).not.toThrow();
    for (const cutoff of [daysAgo(29), NOON, new Date(NaN)]) expect(() => assertSafeCutoff('gaps', cutoff)).toThrow(RangeError);
    const prisma = { gap: { deleteMany: vi.fn() } };
    const repository = new PrismaRetentionRepository(prisma as unknown as PrismaClient);
    await expect(repository.deleteBatch('gaps', NOON, [], 10)).rejects.toThrow(RangeError);
    expect(prisma.gap.deleteMany).not.toHaveBeenCalled();
  });
});

describe('simulação e exclusão', () => {
  function storeEverything() {
    storeConversation([100, 91]);
    storeConversation([100, 10]);
    storeGap(181);
    storeGap(179);
    storeAttempts('bruno', 31);
    storeAttempts('carla', 29);
  }
  const EXPECTED = { attempts: 1, gaps: 1, alerts: 0, llmUsage: 0, clearedContexts: 1, messages: 3, conversations: 1 };

  it('a simulação conta o mesmo que a exclusão e não muda banco nem memória', async () => {
    storeEverything();
    const oldSession = getOrCreateSession('bruno');
    oldSession.lastUsedAt = new Date(NOON.getTime() - 3 * HOUR);
    const before = structuredClone([tables.conversations, tables.messages, tables.gaps, records.attempts]);
    await createJob({ RETENTION_MODE: 'simulate' }).tick();
    expect(lastFields()).toEqual({ mode: 'simulate', ...EXPECTED, durationMs: expect.any(Number) });
    expect([tables.conversations, tables.messages, tables.gaps, records.attempts]).toEqual(before);
    expect(getSession(oldSession.id)).toBeDefined();

    await createJob().tick();
    expect(lastFields()).toEqual({ mode: 'delete', ...EXPECTED, durationMs: expect.any(Number) });
    expect(tables.gaps).toHaveLength(1);
    expect([...records.attempts.keys()]).toEqual(['carla']);
    expect(getSession(oldSession.id)).toBeUndefined();
  });

  it('exatamente no prazo fica; um milissegundo antes, sai', async () => {
    const kept = storeGap(180);
    storeGap(180 + 1 / DAY);
    await createJob().tick();
    expect(tables.gaps.map(({ id }) => id)).toEqual([kept.id]);
  });

  it('ordem: contexto e mensagens antes das conversas', async () => {
    await createJob().tick();
    expect(retention.calls).toEqual(['attempts', 'gaps', 'alerts', 'llmUsage', 'contexts', 'messages', 'conversations']);
  });

  it('em lotes, até acabar', async () => {
    for (let i = 0; i < BATCH_SIZE + 1; i++) storeGap(200);
    await createJob().tick();
    expect(tables.gaps).toHaveLength(0);
    expect(retention.calls.filter((table) => table === 'gaps')).toHaveLength(2);
    expect(lastFields()).toMatchObject({ gaps: BATCH_SIZE + 1 });
  });

  it('o alerta dura mais que a mensagem: fica sem a ligação', async () => {
    const conversationId = storeConversation([100]);
    const alert = { id: randomUUID(), employeeId: 'bruno', type: 'bypass' as const, createdAt: daysAgo(100) };
    tables.alerts.push({ ...alert, conversationId, messageId: tables.messages[0].id });
    await createJob().tick();
    expect(tables.conversations.size).toBe(0);
    expect(tables.alerts).toEqual([{ ...alert, conversationId: null, messageId: null }]);
  });
});

describe('situações das conversas', () => {
  it('parada há mais de 90 dias sai, também com atendente ou encerrada', async () => {
    storeConversation([91]);
    storeConversation([91], 'human_agent');
    storeConversation([91], 'closed');
    await createJob().tick();
    expect(tables.conversations.size).toBe(0);
    expect(tables.messages).toHaveLength(0);
  });

  it('em uso não é tocada; fica para quando sair da memória', async () => {
    const id = storeConversation([100, 91]);
    const session = { ...getOrCreateSession('bruno'), id };
    restoreSession(session, new ConversationMemory());
    await createJob().tick();
    expect(tables.messagesOf(id)).toHaveLength(2);

    session.lastUsedAt = new Date(NOON.getTime() - 3 * HOUR);
    await createJob().tick();
    expect(tables.conversations.has(id)).toBe(false);
  });

  it('antiga e ainda aberta perde as mensagens vencidas e o contexto, e continua com o atendente', async () => {
    const id = storeConversation([100, 10], 'human_agent');
    await createJob().tick();
    expect(tables.messagesOf(id)).toHaveLength(1);
    const row = tables.conversations.get(id)!;
    expect(row).toMatchObject({ status: 'human_agent', summary: null });
    expect(row.state).toMatchObject({ sessionState: 'with-human-agent', pendingQuestions: [], history: [], memory: [] });
    expect(JSON.stringify(row)).not.toContain(SECRET);

    // No dia seguinte, sem mensagem vencida, o contexto novo não é apagado
    row.summary = 'novo';
    await createJob().tick();
    expect(tables.conversations.get(id)?.summary).toBe('novo');
  });

  it('vencida não é retomada no modo delete; na simulação, sim', () => {
    const policy = parseRetentionPolicy(ENV);
    expect(isConversationExpired(policy, daysAgo(91))).toBe(true);
    expect(isConversationExpired(policy, daysAgo(89))).toBe(false);
    expect(isConversationExpired({ ...policy, mode: 'simulate' }, daysAgo(91))).toBe(false);
  });
});

describe('memória da API', () => {
  it('tentativas vencidas saem da memória e do arquivo; bloqueio ativo e tentativa recente ficam', async () => {
    const activeLock = new Date(NOON.getTime() + HOUR);
    storeAttempts('bruno', 31);
    storeAttempts('ana', 31, activeLock);
    restoreEmployeeControl({
      bruno: { tentativasErradas: 2, atualizadoEm: daysAgo(31).getTime() },
      ana: { tentativasErradas: 3, bloqueadoAte: activeLock.getTime(), atualizadoEm: daysAgo(31).getTime() },
      carla: { tentativasErradas: 1, atualizadoEm: daysAgo(1).getTime() },
    });
    await createJob().tick();
    expect(Object.keys(exportEmployeeControl(true)).sort()).toEqual(['ana', 'carla']);
    expect(isLocked('ana')).toBe(true);
    expect([...records.attempts.keys()]).toEqual(['ana']);
  });

  it('listas das rotas: saem os vencidos, e o alerta perde o trecho junto com a mensagem', async () => {
    const alert = (age: number) => ({
      id: randomUUID(),
      employeeId: 'bruno',
      type: 'bypass' as const,
      text: SECRET,
      createdAt: daysAgo(age),
    });
    restoreRecords([alert(1), alert(91), alert(181)], [storeGap(1), storeGap(181)]);
    await createJob().tick();
    expect(listAlerts().map(({ trecho }) => trecho)).toEqual([SECRET, NOT_STORED_TEXT]);
    expect(listGaps()).toHaveLength(1);
  });

  it('a cópia do estado ilegível sai só depois do prazo', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'retention-'));
    try {
      const path = join(folder, 'estado.json');
      const copy = `${path}.corrompido`;
      const storage = new FileStateStorage(path, { warn: () => {} });
      // Sem o arquivo, nada acontece
      await storage.removeCorruptedCopy(NOON);
      await writeFile(copy, '{');
      await utimes(copy, daysAgo(10), daysAgo(10));
      await storage.removeCorruptedCopy(daysAgo(30));
      await expect(access(copy)).resolves.toBeUndefined();
      await storage.removeCorruptedCopy(daysAgo(5));
      await expect(access(copy)).rejects.toThrow();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe('horário e falhas', () => {
  it('só a partir das 3h de Brasília, uma vez por dia', async () => {
    const job = createJob();
    const runs = () => logger.info.mock.calls.length;
    vi.setSystemTime(new Date('2026-12-28T05:59:00Z'));
    await job.tick();
    expect(runs()).toBe(0);
    vi.setSystemTime(new Date('2026-12-28T06:00:00Z'));
    await job.tick();
    await job.tick();
    expect(runs()).toBe(1);
    // Depois da meia-noite, espera as 3h outra vez
    vi.setSystemTime(new Date('2026-12-29T03:30:00Z'));
    await job.tick();
    expect(runs()).toBe(1);
    vi.setSystemTime(new Date('2026-12-29T06:00:00Z'));
    await job.tick();
    expect(runs()).toBe(2);
  });

  it('não roda antes de juntar o arquivo de estado com o banco', async () => {
    let reconciled = false;
    const job = createJob({}, { reconciled: () => reconciled });
    await job.tick();
    expect(retention.calls).toEqual([]);
    reconciled = true;
    await job.tick();
    expect(retention.calls).not.toEqual([]);
  });

  it('falha no meio: o que saiu continua excluído, o log leva só o tipo e o código, e tenta de novo em 30 minutos', async () => {
    storeGap(200);
    storeConversation([91]);
    retention.failure = { table: 'messages', error: Object.assign(new Error(SECRET), { code: 'P2010' }) };
    const job = createJob();
    await job.tick();
    expect(job.status()).toMatchObject({ lastRunFailed: true, lastCompletedAt: null });
    expect(tables.gaps).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ gaps: 1, reason: 'Error P2010' }), expect.any(String));
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(SECRET);

    retention.failure = undefined;
    await job.tick();
    expect(tables.messages).toHaveLength(1);
    vi.setSystemTime(NOON.getTime() + RETRY_DELAY_MS);
    await job.tick();
    expect(tables.messages).toHaveLength(0);
    expect(job.status()).toMatchObject({ lastRunFailed: false, lastCompletedAt: expect.any(String) });
  });

  it('banco que cai durante a execução conta como falha', async () => {
    databaseUp = false;
    const job = createJob();
    await job.tick();
    expect(job.status().lastRunFailed).toBe(true);
  });

  it('no encerramento, para no fim do lote', async () => {
    for (let i = 0; i < BATCH_SIZE + 1; i++) storeGap(200);
    const job = createJob();
    void job.tick();
    await job.stop();
    expect(tables.gaps.length).toBeGreaterThan(0);
    expect(logger.info).not.toHaveBeenCalled();
    expect(job.status().lastCompletedAt).toBeNull();
  });

  it('o log da execução tem só o modo, as quantidades e a duração', async () => {
    storeConversation([100, 91]);
    await createJob().tick();
    expect(Object.keys(lastFields() ?? {}).sort()).toEqual(
      ['mode', ...RETENTION_TABLES, 'clearedContexts', 'durationMs'].sort(),
    );
  });
});

describe('API', () => {
  async function start(changes: RetentionEnv = {}) {
    return buildApp({
      logger: false,
      armazenamento: new MemoryStateStorage(),
      retention: { ...ENV, ...changes },
      database: {
        url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
        createClient: async () => ({
          $queryRaw: async () => {
            if (!databaseUp) throw new Error('fora do ar');
          },
          $disconnect: async () => {},
          conversations: tables,
          records,
          retention,
          knowledge: new MemoryPublishedKnowledge(),
        }),
      },
    });
  }
  type App = Awaited<ReturnType<typeof start>>;
  const status = async (app: App) => (await app.inject({ method: 'GET', url: '/api/health' })).json().retention;

  it('desligada às 3h, exclui assim que sobe, e o /api/health mostra a execução', async () => {
    storeConversation([91]);
    const app = await start();
    await expect.poll(async () => (await status(app)).lastCompletedAt).toBe(NOON.toISOString());
    expect(await status(app)).toEqual({
      mode: 'delete',
      lastCompletedAt: NOON.toISOString(),
      lastRunFailed: false,
      configInvalid: false,
    });
    expect(tables.conversations.size).toBe(0);
    await app.close();
  });

  it('com o banco fora do ar, exclui quando ele volta', async () => {
    databaseUp = false;
    storeGap(200);
    const app = await start();
    expect((await status(app)).lastCompletedAt).toBeNull();
    expect(tables.gaps).toHaveLength(1);
    databaseUp = true;
    await expect.poll(() => tables.gaps.length, { timeout: 5_000 }).toBe(0);
    await app.close();
  }, 15_000);

  it('sem as variáveis, a API sobe, atende e não exclui nada', async () => {
    storeGap(1000);
    const app = await start(Object.fromEntries(Object.keys(ENV).map((name) => [name, ''])));
    const response = await app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId: 'bruno', mensagem: 'oi' } });
    expect(response.statusCode).toBe(200);
    expect(await status(app)).toEqual({ mode: null, lastCompletedAt: null, lastRunFailed: false, configInvalid: true });
    await app.close();
    expect(tables.gaps).toHaveLength(1);
  });
});

describe('comandos enviados ao Prisma', () => {
  const cutoff = cutoffsFor({ conversations: 90, gaps: 90, alerts: 90, attempts: 90, llmUsage: 90 }, NOON).conversations;
  const state = { version: 99, history: [turn] };

  it('mensagens e conversas em uso ficam de fora, com limite por lote', async () => {
    const deleteMany = vi.fn(async () => ({ count: 2 }));
    const prisma = { message: { deleteMany }, conversation: { deleteMany } } as unknown as PrismaClient;
    const repository = new PrismaRetentionRepository(prisma);
    expect(await repository.deleteBatch('messages', cutoff, ['a'], 10)).toBe(2);
    expect(deleteMany).toHaveBeenLastCalledWith({
      where: { createdAt: { lt: cutoff }, conversationId: { notIn: ['a'] } },
      limit: 10,
    });
    await repository.deleteBatch('conversations', cutoff, ['a'], 10);
    expect(deleteMany).toHaveBeenLastCalledWith({
      where: { lastMessageAt: { lt: cutoff }, id: { notIn: ['a'] }, messages: { none: { createdAt: { gte: cutoff } } } },
      limit: 10,
    });
  });

  it('o contexto só é limpo se a conversa não mudou desde a leitura; formato desconhecido fica vazio', async () => {
    const row = { id: 'a', state, lastMessageAt: daysAgo(1) };
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const prisma = { conversation: { findMany: vi.fn(async () => [row]), updateMany } } as unknown as PrismaClient;
    const result = await new PrismaRetentionRepository(prisma).clearContexts(cutoff, [], 1);
    expect(result).toEqual({ cleared: 0, lastId: 'a' });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'a', lastMessageAt: row.lastMessageAt },
      data: { summary: null, state: {} },
    });
  });
});

describe('arquivos do servidor', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

  it('o compose passa todas as variáveis à API e não falha se faltarem no .env', () => {
    const compose = read('docker-compose.yml');
    for (const name of Object.keys(ENV)) expect(compose).toContain(`      ${name}: \${${name}:-}`);
  });

  it('o backup.sh tem fim de linha LF', () => {
    expect(read('scripts/backup.sh')).not.toContain('\r');
    expect(read('.gitattributes')).toContain('*.sh text eol=lf');
  });
});
