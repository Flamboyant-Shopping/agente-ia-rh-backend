import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { knowledgeItems } from '../src/data/loader.js';
import { envSchema } from '../src/env.js';
import { currentKnowledgeBase, fileKnowledge, setKnowledgeBase, type KnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { FileKnowledgeCopy } from '../src/knowledge/knowledge-copy.js';
import { KnowledgeSync, knowledgeStatus, REJECTED_RETRY_MS, setKnowledgeSync } from '../src/knowledge/knowledge-sync.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { MemoryConversationRepository } from './helpers/memory-conversations.js';
import { MemoryPublishedKnowledge, publishedItem } from './helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from './helpers/memory-records.js';
import { MemoryRetentionRepository } from './helpers/memory-retention.js';

// Base lida do banco, com as tabelas em memória e a cópia numa pasta temporária. A busca é a TF-IDF: os vetores ficam em
// stored-embeddings.test.ts.

const ITEM = 'va-valor';
// 28/12/2026 12:00 em Brasília
const NOON = new Date('2026-12-28T15:00:00Z');

const logger = {
  info: vi.fn<(message: string) => void>(),
  warn: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};

let original: KnowledgeBase;
let folder: string;
let copy: FileKnowledgeCopy;
let tables: MemoryPublishedKnowledge;
let databaseUp: boolean;

const createSync = () => {
  const sync = new KnowledgeSync({ repository: () => (databaseUp ? tables : undefined), copy, logger });
  setKnowledgeSync(sync);
  return sync;
};
const startSync = async () => {
  const sync = createSync();
  await sync.start();
  return sync;
};
const idsInUse = () => currentKnowledgeBase().items.map(({ id }) => id);
const answerInUse = () => currentKnowledgeBase().items.find(({ id }) => id === ITEM)?.respostaAprovada;
const fileIds = knowledgeItems.map(({ id }) => id);

/** Uma versão nova do item, já aprovada */
function publishAnswer(answer: string, versionId = `${ITEM}-v2`) {
  tables.items = tables.items.map((item) =>
    item.id === ITEM
      ? publishedItem({ ...knowledgeItems.find(({ id }) => id === ITEM)!, respostaAprovada: answer }, { versionId })
      : item,
  );
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON });
  vi.clearAllMocks();
  original = currentKnowledgeBase();
  folder = await mkdtemp(join(tmpdir(), 'knowledge-'));
  copy = new FileKnowledgeCopy(join(folder, 'dados-runtime', 'knowledge-base.json'));
  tables = new MemoryPublishedKnowledge();
  databaseUp = true;
});

afterEach(async () => {
  vi.useRealTimers();
  setKnowledgeSync(undefined);
  setKnowledgeBase(original);
  await rm(folder, { recursive: true, force: true });
});

describe('KNOWLEDGE_SOURCE', () => {
  it('sem valor, é file; valor desconhecido é recusado', () => {
    expect(envSchema.parse({}).KNOWLEDGE_SOURCE).toBe('file');
    expect(envSchema.parse({ KNOWLEDGE_SOURCE: '' }).KNOWLEDGE_SOURCE).toBe('file');
    expect(envSchema.parse({ KNOWLEDGE_SOURCE: 'database' }).KNOWLEDGE_SOURCE).toBe('database');
    expect(envSchema.safeParse({ KNOWLEDGE_SOURCE: 'banco' }).success).toBe(false);
  });
});

describe('subida com a base do banco', () => {
  it('monta a mesma base do arquivo, na mesma ordem, e grava a cópia', async () => {
    await startSync();
    expect(currentKnowledgeBase().items).toEqual(fileKnowledge.items);
    expect(currentKnowledgeBase().topics).toEqual(fileKnowledge.topics);
    expect(knowledgeStatus()).toEqual({
      source: 'database',
      items: 16,
      loadedAt: NOON.toISOString(),
      lastReadFailed: false,
    });
    expect(await copy.load()).toEqual(tables.items);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('item vencido fica de fora; no último dia, ainda vale', async () => {
    tables.items[0].validUntil = '2026-12-27';
    tables.items[1].validUntil = '2026-12-28';
    await startSync();
    expect(idsInUse()).toEqual(fileIds.slice(1));
  });

  it('com o banco fora do ar, usa a última cópia; quando ele volta com a mesma base, só muda a origem', async () => {
    publishAnswer('Resposta do banco.');
    await startSync();
    setKnowledgeBase(original);

    databaseUp = false;
    const sync = await startSync();
    expect(answerInUse()).toBe('Resposta do banco.');
    expect(knowledgeStatus()).toMatchObject({ source: 'copy', lastReadFailed: true });

    databaseUp = true;
    const base = currentKnowledgeBase();
    await sync.sync();
    expect(currentKnowledgeBase()).toBe(base);
    expect(knowledgeStatus()).toMatchObject({ source: 'database', lastReadFailed: false });
  });

  it('item da cópia que venceu depois de gravada não volta', async () => {
    tables.items[0].validUntil = '2026-12-28';
    await startSync();
    databaseUp = false;
    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
    await startSync();
    expect(idsInUse()).toEqual(fileIds.slice(1));
  });

  it('sem banco e sem cópia, usa o base.json e registra erro; quando o banco volta, troca', async () => {
    publishAnswer('Resposta do banco.');
    databaseUp = false;
    const sync = await startSync();
    expect(currentKnowledgeBase().items).toEqual(fileKnowledge.items);
    expect(knowledgeStatus()).toMatchObject({ source: 'file', lastReadFailed: true });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('using base.json'));

    databaseUp = true;
    await sync.sync();
    expect(answerInUse()).toBe('Resposta do banco.');
    expect(knowledgeStatus().source).toBe('database');
  });
});

describe('cópia local', () => {
  it('a gravação não deixa arquivo provisório', async () => {
    await copy.save(tables.items);
    expect(await readdir(join(folder, 'dados-runtime'))).toEqual(['knowledge-base.json']);
  });

  it.each<[string, (text: string) => string]>([
    ['cortada no meio', (text) => text.slice(0, 500)],
    ['com um texto alterado', (text) => text.replace('va-valor-v1', 'va-valor-v9')],
    ['sem um campo', (text) => text.replace('"checksum"', '"outro"')],
  ])('%s: é recusada, e a API sobe com o base.json', async (_case, damage) => {
    await copy.save(tables.items);
    const damaged = damage(await readFile(copy.path, 'utf8'));
    await writeFile(copy.path, damaged);
    await expect(copy.load()).rejects.toThrow('the copy');

    databaseUp = false;
    await startSync();
    expect(knowledgeStatus().source).toBe('file');
  });

  it('falha ao gravar a cópia não impede o uso da base do banco', async () => {
    copy.save = async () => {
      throw new Error('disco cheio');
    };
    await startSync();
    expect(knowledgeStatus()).toMatchObject({ source: 'database', lastReadFailed: false });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('failed to save the local copy'));
  });
});

describe('conferência periódica', () => {
  it('sem mudança, não relê o conteúdo nem troca a base', async () => {
    const sync = await startSync();
    const base = currentKnowledgeBase();
    await sync.sync();
    await sync.sync();
    expect(currentKnowledgeBase()).toBe(base);
    expect(tables.contentReads).toBe(1);
  });

  it.each<[string, () => void, () => void]>([
    ['versão nova', () => publishAnswer('Nova.'), () => expect(answerInUse()).toBe('Nova.')],
    ['item que saiu', () => tables.items.shift(), () => expect(idsInUse()).toEqual(fileIds.slice(1))],
    ['ordem', () => tables.items.reverse(), () => expect(idsInUse()).toEqual([...fileIds].reverse())],
  ])('%s: troca a base inteira, sem reiniciar', async (_case, change, check) => {
    const sync = await startSync();
    change();
    await sync.sync();
    check();
    expect(await copy.load()).toEqual(tables.items);
  });

  it('item que vence com a API no ar sai na virada do dia', async () => {
    tables.items[0].validUntil = '2026-12-28';
    const sync = await startSync();
    expect(idsInUse()).toEqual(fileIds);
    // 00:30 do dia 29 em Brasília
    vi.setSystemTime(new Date('2026-12-29T03:30:00Z'));
    await sync.sync();
    expect(idsInUse()).toEqual(fileIds.slice(1));
  });

  it.each(['do banco', 'da cópia'])('base %s: item que vence com o banco fora do ar sai na virada do dia', async (origin) => {
    tables.items[0].validUntil = '2026-12-28';
    let sync = await startSync();
    databaseUp = false;
    if (origin === 'da cópia') sync = await startSync();
    expect(knowledgeStatus()).toMatchObject({ source: origin === 'da cópia' ? 'copy' : 'database', items: 16 });

    // 23:59 e 00:00 em Brasília, sem nenhuma troca da base
    vi.setSystemTime(new Date('2026-12-29T02:59:00Z'));
    await sync.sync();
    expect(idsInUse()).toEqual(fileIds);
    vi.setSystemTime(new Date('2026-12-29T03:00:00Z'));
    expect(idsInUse()).toEqual(fileIds.slice(1));
    expect(knowledgeStatus()).toMatchObject({ items: 15, loadedAt: NOON.toISOString(), lastReadFailed: true });

    // Quando o banco volta, a base inteira é trocada
    databaseUp = true;
    await sync.sync();
    expect(idsInUse()).toEqual(fileIds.slice(1));
    expect(knowledgeStatus()).toMatchObject({ source: 'database', loadedAt: '2026-12-29T03:00:00.000Z' });
  });

  it('banco fora do ar: a base continua, com um aviso só e sem a mensagem do erro no log', async () => {
    const sync = await startSync();
    const base = currentKnowledgeBase();
    tables.failure = new Error('texto que não pode ir para o log');
    await sync.sync();
    await sync.sync();
    expect(currentKnowledgeBase()).toBe(base);
    expect(knowledgeStatus()).toMatchObject({ source: 'database', items: 16, lastReadFailed: true });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).not.toContain('texto que não pode');

    tables.failure = undefined;
    await sync.sync();
    expect(knowledgeStatus().lastReadFailed).toBe(false);
  });

  it.each<[string, () => void]>([
    ['vazia', () => (tables.items = [])],
    ['com um tema que não existe', () => {
      const item = { ...knowledgeItems[0], tema: 'Inventado' };
      tables.items[0] = publishedItem(item, { versionId: 'v2' });
    }],
    ['com o hash errado', () => {
      tables.items[0] = { ...tables.items[0], versionId: 'v2', contentHash: '0'.repeat(64) };
    }],
  ])('base %s: a atual e a cópia continuam', async (_case, change) => {
    const sync = await startSync();
    const base = currentKnowledgeBase();
    const saved = await copy.load();
    change();
    await sync.sync();
    expect(currentKnowledgeBase()).toBe(base);
    expect(knowledgeStatus().lastReadFailed).toBe(true);
    expect(await copy.load()).toEqual(saved);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('base recusada não é montada de novo a cada conferência, só depois da espera ou quando muda', async () => {
    const sync = await startSync();
    tables.items = [];
    await sync.sync();
    await sync.sync();
    expect(logger.error).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOON.getTime() + REJECTED_RETRY_MS);
    await sync.sync();
    expect(logger.error).toHaveBeenCalledTimes(2);

    tables.items = [publishedItem(knowledgeItems[0])];
    await sync.sync();
    expect(idsInUse()).toEqual([knowledgeItems[0].id]);
    expect(knowledgeStatus().lastReadFailed).toBe(false);
  });

  it('antes da subida terminar e depois do encerramento, não faz nada', async () => {
    const sync = createSync();
    await sync.sync();
    expect(tables.contentReads).toBe(0);
    await sync.start();
    await sync.stop();
    publishAnswer('Nova.');
    await sync.sync();
    expect(answerInUse()).not.toBe('Nova.');
  });
});

describe('API', () => {
  async function start() {
    const records = new MemoryRecordsRepository();
    return buildApp({
      logger: false,
      armazenamento: new MemoryStateStorage(),
      databaseKnowledge: { copy },
      database: {
        url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
        createClient: async () => ({
          $queryRaw: async () => {
            if (!databaseUp) throw new Error('fora do ar');
          },
          $disconnect: async () => {},
          conversations: new MemoryConversationRepository(),
          records,
          retention: new MemoryRetentionRepository(records),
          knowledge: tables,
        }),
      },
    });
  }

  it('sobe com a base do banco e a mostra nas rotas', async () => {
    publishAnswer('Resposta do banco.');
    const app = await start();
    const { itens } = (await app.inject({ method: 'GET', url: '/api/base' })).json();
    expect(itens.map(({ id }: { id: string }) => id)).toEqual(fileIds);
    expect(itens.find(({ id }: { id: string }) => id === ITEM).respostaAprovada).toBe('Resposta do banco.');
    const { knowledgeBase } = (await app.inject({ method: 'GET', url: '/api/health' })).json();
    expect(knowledgeBase).toMatchObject({ source: 'database', items: 16, lastReadFailed: false });
    await app.close();
  });

  it('com o banco fora do ar na subida, atende com o base.json e troca quando ele volta', async () => {
    publishAnswer('Resposta do banco.');
    databaseUp = false;
    const app = await start();
    expect(knowledgeStatus().source).toBe('file');
    databaseUp = true;
    await expect.poll(() => knowledgeStatus().source, { timeout: 5_000 }).toBe('database');
    expect(answerInUse()).toBe('Resposta do banco.');
    await app.close();
  }, 15_000);
});
