import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredIdentificationAttempts } from '../src/database/records.js';
import { DailyBudget } from '../src/pipeline/budget.js';
import {
  clearEmployeeControl,
  isLocked,
  recordFailedAttempt,
  resetAttempts,
  unlockEmployee,
} from '../src/pipeline/employee-control.js';
import { clearRecords } from '../src/pipeline/records.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { RuntimeState } from '../src/storage/runtime-state.js';
import { StateReconciliation } from '../src/storage/state-reconciliation.js';
import { MemoryRecordsRepository } from './helpers/memory-records.js';
import { montarGeradorFalso } from './helpers/fake-chat.js';

// Bloqueio e limite de gasto entre o arquivo de estado e o banco, os dois em memória. Cada "start" é uma execução nova
// da API: memória zerada, com o mesmo arquivo e o mesmo banco.

// 28/12/2026 12:00 em Brasília (15:00 UTC)
const NOON = new Date('2026-12-28T15:00:00Z');
const TODAY = '2026-12-28';
const MINUTE = 60 * 1000;
const LIMIT_USD = 1;

let file: MemoryStateStorage;
let records: MemoryRecordsRepository;
let databaseUp: boolean;
let budget: DailyBudget;
let state: RuntimeState | undefined;
let reconciliation: StateReconciliation;
const logger = { info: vi.fn<(message: string) => void>(), warn: vi.fn<(message: string) => void>() };

async function start() {
  clearEmployeeControl();
  clearRecords();
  budget = new DailyBudget(LIMIT_USD);
  reconciliation = new StateReconciliation(
    { whenChecked: async () => {}, availableClient: () => (databaseUp ? { records } : undefined) },
    budget,
    logger,
  );
  state = new RuntimeState(file, budget, logger, reconciliation);
  await state.load();
  await reconciliation.sync();
}

/** Encerra como o servidor: última gravação no arquivo e no banco */
async function stop() {
  state?.shutdown();
  await state?.waitForWrites();
  await reconciliation.waitForWrites();
  state = undefined;
}

async function restart() {
  await stop();
  vi.setSystemTime(Date.now() + 1_000);
  await start();
}

/** O banco volta: a verificação da conexão chama a conciliação */
async function databaseReturns() {
  databaseUp = true;
  await reconciliation.sync();
}

/** Chamada já gravada no banco */
function storeUsage(costUsd: number, createdAt = new Date(NOON.getTime() - MINUTE), day = TODAY) {
  records.tables.llmUsage.push({
    id: randomUUID(),
    conversationId: randomUUID(),
    kind: 'answer',
    model: 'claude-haiku-5-5',
    costUsd,
    day,
    createdAt,
  });
}

function storeAttempts(changes: Partial<StoredIdentificationAttempts> = {}) {
  records.attempts.set('bruno', {
    employeeId: 'bruno',
    failedAttempts: 3,
    lockedUntil: new Date(NOON.getTime() + 20 * MINUTE),
    updatedAt: new Date(NOON.getTime() - 10 * MINUTE),
    ...changes,
  });
}

const saveFile = (gastoUsd: number, perfis = {}) => file.save({ orcamento: { dia: TODAY, gastoUsd }, perfis });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  file = new MemoryStateStorage();
  records = new MemoryRecordsRepository();
  databaseUp = true;
  logger.info.mockClear();
  logger.warn.mockClear();
});

afterEach(async () => {
  await stop();
  clearEmployeeControl();
  vi.useRealTimers();
});

describe('gasto do dia', () => {
  it('total do arquivo maior que a soma do banco: vale o do arquivo, sem linha nova para a diferença', async () => {
    await saveFile(0.4);
    storeUsage(0.3);
    await start();
    expect(budget.spentTodayUsd()).toBeCloseTo(0.4, 10);
    expect(records.tables.llmUsage).toHaveLength(1);
  });

  it('soma do banco maior que o total do arquivo: vale a do banco', async () => {
    await saveFile(0.1);
    storeUsage(0.2);
    storeUsage(0.15);
    await start();
    expect(budget.spentTodayUsd()).toBeCloseTo(0.35, 10);
    // O arquivo passa a ter o total certo
    await stop();
    expect((await file.load()).orcamento?.gastoUsd).toBeCloseTo(0.35, 10);
  });

  it.each([
    ['arquivo maior', 0.4, 0.3, 0.45],
    ['banco maior', 0.1, 0.3, 0.35],
  ])('banco volta com gasto desta execução já gravado nele (%s): nada conta duas vezes', async (_case, inFile, inDatabase, total) => {
    databaseUp = false;
    await saveFile(inFile);
    storeUsage(inDatabase);
    await start();
    expect(budget.spentTodayUsd()).toBeCloseTo(inFile, 10);

    // A chamada chega ao banco antes da conciliação
    vi.setSystemTime(NOON.getTime() + MINUTE);
    budget.add(0.05);
    storeUsage(0.05, new Date());
    await databaseReturns();
    expect(budget.spentTodayUsd()).toBeCloseTo(total, 10);

    // Outra queda e outra volta na mesma execução também não somam de novo
    databaseUp = false;
    await reconciliation.sync();
    await databaseReturns();
    expect(budget.spentTodayUsd()).toBeCloseTo(total, 10);

    await restart();
    expect(budget.spentTodayUsd()).toBeCloseTo(total, 10);
  });

  it('o dia segue Brasília: às 22h ainda conta o gasto do dia; à meia-noite, zera', async () => {
    storeUsage(0.3);
    vi.setSystemTime(new Date('2026-12-29T01:00:00Z'));
    await start();
    expect(budget.spentTodayUsd()).toBeCloseTo(0.3, 10);
    vi.setSystemTime(new Date('2026-12-29T03:00:00Z'));
    expect(budget.spentTodayUsd()).toBe(0);
    await restart();
    expect(budget.spentTodayUsd()).toBe(0);
  });
});

describe('Claude suspenso com o gasto desconhecido', () => {
  const answer = { resposta: async () => ({}), texto: async () => 'ok' };

  it('banco fora do ar e arquivo perdido: não chama o Claude, nem depois de outro reinício, até o banco voltar', async () => {
    databaseUp = false;
    storeUsage(0.3);
    await start();
    // Uma mudança grava o arquivo, que não pode passar a dizer que o gasto é zero
    recordFailedAttempt('bruno');
    await restart();
    expect(budget.isSuspended()).toBe(true);
    const { gerador, texto } = montarGeradorFalso(answer, { budget });
    const history = [{ question: 'qual o valor do vale?', replies: ['R$ 600.'] }];
    expect(await gerador.rewrite('e isso?', history)).toBeNull();
    expect(texto).not.toHaveBeenCalled();

    await databaseReturns();
    expect(budget.isSuspended()).toBe(false);
    expect(budget.spentTodayUsd()).toBeCloseTo(0.3, 10);
    expect(await gerador.rewrite('e isso?', history)).not.toBeNull();
  });

  it('banco fora do ar com o arquivo intacto: o Claude continua, com o gasto do arquivo', async () => {
    databaseUp = false;
    await saveFile(0.4);
    await start();
    expect(budget.isSuspended()).toBe(false);
    expect(budget.spentTodayUsd()).toBeCloseTo(0.4, 10);
  });

  it('na virada do dia, o gasto volta a ser conhecido', async () => {
    databaseUp = false;
    await start();
    expect(budget.isSuspended()).toBe(true);
    vi.setSystemTime(new Date('2026-12-29T03:00:00Z'));
    expect(budget.isSuspended()).toBe(false);
  });

  it('sem banco configurado, arquivo perdido sobe zerado e o Claude continua, como antes', async () => {
    budget = new DailyBudget(LIMIT_USD);
    const withoutDatabase = new RuntimeState(file, budget, logger);
    await withoutDatabase.load();
    expect(budget.isSuspended()).toBe(false);
    recordFailedAttempt('bruno');
    resetAttempts('bruno');
    await withoutDatabase.waitForWrites();
    expect((await file.load()).perfis).toEqual({});
    withoutDatabase.shutdown();
    // O afterEach encerra a última execução com banco
    reconciliation = new StateReconciliation({ whenChecked: async () => {}, availableClient: () => undefined }, budget, logger);
  });
});

describe('tentativas e bloqueio', () => {
  const failThreeTimes = () => {
    for (let i = 0; i < 3; i++) recordFailedAttempt('bruno');
  };

  it('vão para o banco a cada mudança e voltam dele se o arquivo se perder', async () => {
    await start();
    failThreeTimes();
    recordFailedAttempt('carla');
    await stop();
    expect(records.attempts.get('bruno')).toMatchObject({ failedAttempts: 3, lockedUntil: expect.any(Date) });

    file = new MemoryStateStorage();
    await start();
    expect(isLocked('bruno')).toBe(true);
    expect(recordFailedAttempt('carla')).toBe(1);
  });

  it('reinício com o banco fora: o bloqueio vale pelo arquivo e chega ao banco quando ele volta', async () => {
    databaseUp = false;
    await saveFile(0);
    await start();
    failThreeTimes();
    await restart();
    expect(isLocked('bruno')).toBe(true);
    expect(records.attempts.size).toBe(0);
    await databaseReturns();
    expect(records.attempts.get('bruno')?.failedAttempts).toBe(3);
  });

  it('desbloqueio com o banco fora continua valendo depois do reinício e da volta do banco', async () => {
    await start();
    failThreeTimes();
    await reconciliation.sync();
    databaseUp = false;
    vi.setSystemTime(NOON.getTime() + MINUTE);
    expect(unlockEmployee('bruno')).toBe(true);
    await restart();
    expect(isLocked('bruno')).toBe(false);
    await databaseReturns();
    expect(isLocked('bruno')).toBe(false);
    expect(records.attempts.get('bruno')).toMatchObject({ failedAttempts: 0, lockedUntil: null });
  });

  it('o registro mais recente vale: liberação no banco sobre bloqueio antigo do arquivo', async () => {
    const lockedUntil = NOON.getTime() + 20 * MINUTE;
    await saveFile(0, {
      bruno: { tentativasErradas: 3, bloqueadoAte: lockedUntil, atualizadoEm: NOON.getTime() - 10 * MINUTE },
    });
    storeAttempts({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date(NOON.getTime() - 5 * MINUTE) });
    await start();
    expect(isLocked('bruno')).toBe(false);
  });

  it('arquivo no formato antigo, sem o horário da mudança, continua aceito', async () => {
    await saveFile(0, { bruno: { tentativasErradas: 3, bloqueadoAte: NOON.getTime() + 20 * MINUTE } });
    await start();
    expect(isLocked('bruno')).toBe(true);
    expect(records.attempts.get('bruno')?.updatedAt).toEqual(NOON);
  });

  describe('arquivo perdido e banco fora na subida', () => {
    beforeEach(() => {
      databaseUp = false;
    });

    it('o bloqueio do banco vale quando ele volta, mesmo que a pessoa tenha confirmado os dados antes', async () => {
      storeAttempts();
      await start();
      expect(isLocked('bruno')).toBe(false);
      resetAttempts('bruno');
      await databaseReturns();
      expect(isLocked('bruno')).toBe(true);
    });

    it('as tentativas novas somam com as do banco, mesmo com outro reinício no meio', async () => {
      storeAttempts({ failedAttempts: 2, lockedUntil: null });
      await start();
      expect(recordFailedAttempt('bruno')).toBe(2);
      await restart();
      await databaseReturns();
      expect(isLocked('bruno')).toBe(true);
      expect(records.attempts.get('bruno')?.failedAttempts).toBe(3);
    });

    it('o desbloqueio feito nesse intervalo vale sobre o banco', async () => {
      storeAttempts();
      await start();
      unlockEmployee('bruno');
      await databaseReturns();
      expect(isLocked('bruno')).toBe(false);
    });
  });

  it('bloqueio vencido no banco não volta', async () => {
    storeAttempts({ lockedUntil: new Date(NOON.getTime() - MINUTE) });
    await start();
    expect(isLocked('bruno')).toBe(false);
    expect(recordFailedAttempt('bruno')).toBe(2);
  });
});

it('falha do banco: um aviso, sem a mensagem do erro, e a conciliação seguinte resolve', async () => {
  await saveFile(0.1);
  storeUsage(0.3);
  records.error = Object.assign(new Error('texto da conversa'), { code: 'P2010' });
  await start();
  await reconciliation.sync();
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn.mock.calls[0][0]).toContain('P2010');
  expect(logger.warn.mock.calls[0][0]).not.toContain('texto da conversa');
  expect(budget.spentTodayUsd()).toBeCloseTo(0.1, 10);

  records.error = undefined;
  await reconciliation.sync();
  expect(budget.spentTodayUsd()).toBeCloseTo(0.3, 10);
});
