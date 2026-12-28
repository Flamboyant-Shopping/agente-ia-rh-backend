import { describe, expect, it, vi } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import { LoadInProgressError, type NewVersion, type VersionChange } from '../src/database/knowledge.js';
import { PrismaKnowledgeRepository } from '../src/database/prisma-knowledge-repository.js';
import { PrismaKnowledgeVersionRepository } from '../src/database/prisma-knowledge-version-repository.js';
import { PrismaPublishedKnowledgeRepository } from '../src/database/prisma-published-knowledge-repository.js';
import { contentHash, toVersionContent } from '../src/knowledge/version-content.js';

// Ordem dos comandos enviados ao banco pela carga, com um cliente falso. Desfazer tudo numa falha é papel do PostgreSQL:
// aqui se confere que tudo passa pela mesma transação e que a falha chega até ela.

const item = knowledgeItems.find(({ id }) => id === 'ps-cen1')!;
const content = toVersionContent(item);

function fakePrisma({ locked = true, replacedCount = 1, rows = [] as object[], items = [] as object[] } = {}) {
  const calls: { name: string; args: { data?: unknown; where?: unknown } }[] = [];
  const record = (name: string, result: unknown) => async (args: object) => {
    calls.push({ name, args });
    return result;
  };
  const client = {
    $queryRaw: async (query: TemplateStringsArray) => {
      calls.push({ name: query.join('?'), args: {} });
      return [{ locked }];
    },
    knowledgeItem: { findMany: async () => items, upsert: record('item.upsert', {}) },
    knowledgeItemVersion: {
      findMany: async () => rows,
      create: record('version.create', {}),
      update: record('version.update', {}),
      updateMany: record('version.updateMany', { count: replacedCount }),
    },
    knowledgeVariation: { createMany: record('variation.createMany', {}) },
  };
  let transactions = 0;
  // Fora da transação não há nenhuma tabela: um acesso direto falharia
  const prisma = {
    $transaction: async (run: (tx: typeof client) => Promise<unknown>) => {
      transactions++;
      return run(client);
    },
  };
  const repository = new PrismaKnowledgeRepository(prisma as never);
  return { repository, calls, transactions: () => transactions };
}

const names = (calls: { name: string }[]) => calls.map(({ name }) => name);
const firstVersion: NewVersion = { itemId: item.id, version: 1, content };

describe('gravação da carga no banco', () => {
  it('pega a trava, grava o rascunho com as variações e só depois aprova, com responsável e data', async () => {
    const { repository, calls, transactions } = fakePrisma();
    await repository.saveVersions('carga', () => ({ positions: [{ id: item.id, position: 12 }], newVersions: [firstVersion] }));
    expect(transactions()).toBe(1);
    expect(calls[0].name).toContain('pg_try_advisory_xact_lock');
    expect(names(calls.slice(1))).toEqual(['item.upsert', 'version.create', 'variation.createMany', 'version.update']);
    expect(calls[1].args).toEqual({
      where: { id: item.id },
      create: { id: item.id, position: 12, createdAt: expect.any(Date) },
      update: { position: 12 },
    });
    expect(calls[2].args.data).toMatchObject({
      status: 'draft',
      source: 'base_json',
      contentHash: contentHash(content),
      audience: { levels: ['analista', 'coordenador'], contractTypes: ['CLT'] },
      reviewedOn: new Date('2026-10-21T00:00:00.000Z'),
    });
    expect(calls[2].args.data).not.toHaveProperty('variations');
    expect((calls[3].args.data as { text: string }[]).map(({ text }) => text)).toEqual(item.variacoes);
    expect(calls[4].args.data).toEqual({ status: 'approved', approvedBy: 'carga', approvedAt: expect.any(Date) });
  });

  it('na versão seguinte, inativa a anterior antes de aprovar a nova, na mesma transação', async () => {
    const { repository, calls, transactions } = fakePrisma();
    const replacement = { ...firstVersion, version: 2, replacedVersionId: 'anterior' };
    await repository.saveVersions('carga', () => ({ positions: [], newVersions: [replacement] }));
    expect(transactions()).toBe(1);
    expect(names(calls.slice(1))).toEqual([
      'version.create',
      'variation.createMany',
      'version.updateMany',
      'version.update',
    ]);
    expect(calls[3].args).toEqual({
      where: { id: 'anterior', status: 'approved' },
      data: { status: 'inactive', inactivatedAt: expect.any(Date) },
    });
  });

  it('com outra carga em andamento, para antes de ler e de gravar', async () => {
    const { repository, calls } = fakePrisma({ locked: false });
    const decide = () => {
      throw new Error('não deveria decidir nada');
    };
    await expect(repository.saveVersions('carga', decide)).rejects.toThrow(LoadInProgressError);
    expect(calls).toHaveLength(1);
  });

  it('se a versão anterior já não era a aprovada, a transação falha antes de aprovar a nova', async () => {
    const { repository, calls } = fakePrisma({ replacedCount: 0 });
    const replacement = { ...firstVersion, version: 2, replacedVersionId: 'anterior' };
    const save = repository.saveVersions('carga', () => ({ positions: [], newVersions: [replacement] }));
    await expect(save).rejects.toThrow('mudou durante a carga');
    expect(names(calls)).not.toContain('version.update');
  });
});

describe('gravação dos rascunhos e da aprovação', () => {
  function fakeVersions({ locked = true, count = 1 } = {}) {
    const calls: { name: string; args: { data?: unknown; where?: unknown } }[] = [];
    const record = (name: string, result: unknown) => async (args: object) => {
      calls.push({ name, args });
      return result;
    };
    const client = {
      $queryRaw: async () => [{ locked }],
      knowledgeItem: {
        findMany: async () => [],
        create: record('item.create', {}),
        deleteMany: record('item.deleteMany', { count }),
      },
      knowledgeItemVersion: {
        create: record('version.create', {}),
        updateMany: record('version.updateMany', { count }),
        deleteMany: record('version.deleteMany', { count }),
      },
      knowledgeVariation: { createMany: record('variation.createMany', {}) },
    };
    const prisma = { $transaction: async (run: (tx: typeof client) => Promise<unknown>) => run(client) };
    return { repository: new PrismaKnowledgeVersionRepository(prisma as never), calls };
  }
  const draft: VersionChange = { action: 'save-draft', itemId: item.id, version: 1, content, validUntil: '2027-01-31' };
  const approval: VersionChange = {
    action: 'approve',
    itemId: item.id,
    draftId: 'rascunho',
    replacedVersionId: 'anterior',
    writtenBy: 'Pessoa Um',
    approvedBy: 'Pessoa Dois',
    limitOverrideReason: null,
  };

  it('item novo com rascunho: cria o item, a versão manual e as variações', async () => {
    const { repository, calls } = fakeVersions();
    await repository.changeVersions(() => ({ ...draft, position: 16 }));
    expect(names(calls)).toEqual(['item.create', 'version.create', 'variation.createMany']);
    expect(calls[1].args.data).toMatchObject({
      status: 'draft',
      source: 'manual',
      contentHash: contentHash(content),
      validUntil: new Date('2027-01-31T00:00:00.000Z'),
    });
  });

  it('ao substituir, apaga só um rascunho, antes de gravar o outro', async () => {
    const { repository, calls } = fakeVersions();
    await repository.changeVersions(() => ({ ...draft, replacedDraftId: 'antigo' }));
    expect(names(calls)).toEqual(['version.deleteMany', 'version.create', 'variation.createMany']);
    expect(calls[0].args.where).toEqual({ id: 'antigo', status: 'draft' });
  });

  it('na aprovação, a anterior sai antes, e a nova guarda os dois nomes', async () => {
    const { repository, calls } = fakeVersions();
    await repository.changeVersions(() => approval);
    expect(calls.map(({ args }) => args)).toEqual([
      { where: { id: 'anterior', status: 'approved' }, data: { status: 'inactive', inactivatedAt: expect.any(Date) } },
      {
        where: { id: 'rascunho', status: 'draft' },
        data: {
          status: 'approved',
          writtenBy: 'Pessoa Um',
          approvedBy: 'Pessoa Dois',
          approvedAt: expect.any(Date),
          limitOverrideReason: null,
        },
      },
    ]);
  });

  it('inativar grava o nome e o motivo', async () => {
    const { repository, calls } = fakeVersions();
    await repository.changeVersions(() => ({
      action: 'inactivate',
      itemId: item.id,
      versionId: 'v1',
      inactivatedBy: 'Pessoa Um',
      reason: 'Encerrado.',
      limitOverrideReason: 'Texto errado.',
      previewSkipReason: null,
    }));
    expect(calls[0].args).toEqual({
      where: { id: 'v1', status: 'approved' },
      data: {
        status: 'inactive',
        inactivatedAt: expect.any(Date),
        inactivatedBy: 'Pessoa Um',
        inactivationReason: 'Encerrado.',
        inactivationOverrideReason: 'Texto errado.',
        previewSkipReason: null,
      },
    });
  });

  it('inativar sem prévia grava o motivo na coluna própria', async () => {
    const { repository, calls } = fakeVersions();
    await repository.changeVersions(() => ({
      action: 'inactivate',
      itemId: item.id,
      versionId: 'v1',
      inactivatedBy: 'Pessoa Um',
      reason: 'Encerrado.',
      limitOverrideReason: null,
      previewSkipReason: 'O modelo não carrega.',
    }));
    expect(calls[0].args.data).toMatchObject({ inactivationOverrideReason: null, previewSkipReason: 'O modelo não carrega.' });
  });

  it('descartar só apaga rascunho, e o item só sai se não tiver nenhuma versão', async () => {
    const discard = { action: 'discard-draft', itemId: item.id, draftId: 'rascunho' } as const;
    const kept = fakeVersions();
    await kept.repository.changeVersions(() => ({ ...discard, removesItem: false }));
    expect(kept.calls).toEqual([{ name: 'version.deleteMany', args: { where: { id: 'rascunho', status: 'draft' } } }]);

    const removed = fakeVersions();
    await removed.repository.changeVersions(() => ({ ...discard, removesItem: true }));
    expect(names(removed.calls)).toEqual(['version.deleteMany', 'item.deleteMany']);
    expect(removed.calls[1].args.where).toEqual({ id: item.id, versions: { none: {} } });
  });

  it('se a linha já não está como se esperava, a transação falha', async () => {
    const { repository, calls } = fakeVersions({ count: 0 });
    await expect(repository.changeVersions(() => approval)).rejects.toThrow('mudou durante a gravação');
    expect(calls).toHaveLength(1);
  });

  it('com outra gravação em andamento, não lê nem grava', async () => {
    const { repository, calls } = fakeVersions({ locked: false });
    await expect(repository.changeVersions(() => approval)).rejects.toThrow(LoadInProgressError);
    expect(calls).toEqual([]);
  });
});

describe('leitura da base no banco', () => {
  const { variations, ...columns } = content;
  const row = {
    ...columns,
    id: 'v1',
    itemId: item.id,
    version: 1,
    source: 'base_json',
    contentHash: contentHash(content),
    reviewedOn: new Date('2026-10-21T00:00:00.000Z'),
    approvedBy: 'carga',
    approvedAt: new Date(),
    variations: variations.map((text, position) => ({ position, text })),
  };
  const items = [{ id: item.id, position: 12, versions: [{ version: 1, source: 'base_json' }] }];

  it('devolve o mesmo conteúdo que foi gravado', async () => {
    const [stored] = await fakePrisma({ rows: [row], items }).repository.findItems();
    expect(stored.position).toBe(12);
    expect(stored.latest).toEqual({ version: 1, source: 'base_json' });
    expect(stored.approved?.content).toEqual(content);
  });

  it('público fora do formato é erro, com o id do item, e não "vale para todos"', async () => {
    const { repository } = fakePrisma({ rows: [{ ...row, audience: { contratos: ['CLT'] } }], items });
    await expect(repository.findItems()).rejects.toThrow(item.id);
  });

  describe('pela API', () => {
    const published = { ...row, validUntil: new Date('2027-01-31T00:00:00.000Z') };

    function fakePublished(queryResult: object[] = []) {
      const findMany = vi.fn<(args: object) => Promise<object[]>>(async () => [published]);
      const queries: { sql: string; values: unknown[] }[] = [];
      const raw = async (query: TemplateStringsArray, ...values: unknown[]) => {
        queries.push({ sql: query.join('?'), values });
        return queryResult;
      };
      const client = { knowledgeItemVersion: { findMany }, $queryRaw: raw, $executeRaw: raw };
      const prisma = { ...client, $transaction: async (run: (tx: typeof client) => Promise<unknown>) => run(client) };
      return { repository: new PrismaPublishedKnowledgeRepository(prisma as never), findMany, queries };
    }

    it('lê só as aprovadas, na ordem da base, com a validade', async () => {
      const { repository, findMany } = fakePublished();
      const version = { id: item.id, versionId: 'v1', validUntil: '2027-01-31' };
      expect(await repository.findPublishedVersions()).toEqual([version]);
      expect(await repository.findPublishedItems()).toEqual([{ ...version, contentHash: contentHash(content), content }]);
      for (const [args] of findMany.mock.calls) {
        expect(args).toMatchObject({
          where: { status: 'approved' },
          orderBy: [{ item: { position: 'asc' } }, { itemId: 'asc' }],
        });
      }
    });

    it('o vetor lido volta a ser o número de 32 bits que o modelo gerou', async () => {
      const vector = [0.1, -0.012345679, 1e-7].map(Math.fround);
      // O pgvector escreve o decimal mais curto
      const { repository } = fakePublished([{ id: 'm1', vector: '[0.1,-0.012345679,1e-07]' }]);
      expect(await repository.findEmbeddingModels('modelo', 'frase')).toEqual([{ id: 'm1', vector }]);
    });

    it('grava todos os vetores num comando só, sem trocar os que já existem', async () => {
      const { repository, queries } = fakePublished();
      await repository.saveEmbeddings('m1', [
        { versionId: 'v1', position: 0, vector: [1, 0] },
        { versionId: 'v1', position: 1, vector: [0, 1] },
      ]);
      expect(queries).toHaveLength(1);
      expect(queries[0].sql).toContain('ON CONFLICT DO NOTHING');
      expect(queries[0].values[0]).toBe('m1');
      expect(JSON.parse(queries[0].values[1] as string)).toEqual([
        { version_id: 'v1', position: 0, embedding: '[1,0]' },
        { version_id: 'v1', position: 1, embedding: '[0,1]' },
      ]);
    });
  });
});
