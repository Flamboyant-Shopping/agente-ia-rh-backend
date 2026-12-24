import { describe, expect, it } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import { LoadInProgressError, type NewVersion } from '../src/database/knowledge.js';
import { PrismaKnowledgeRepository } from '../src/database/prisma-knowledge-repository.js';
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
    knowledgeItem: { findMany: async () => items, create: record('item.create', {}) },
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
    await repository.saveVersions('carga', () => [firstVersion]);
    expect(transactions()).toBe(1);
    expect(calls[0].name).toContain('pg_try_advisory_xact_lock');
    expect(names(calls.slice(1))).toEqual(['item.create', 'version.create', 'variation.createMany', 'version.update']);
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
    await repository.saveVersions('carga', () => [{ ...firstVersion, version: 2, replacedVersionId: 'anterior' }]);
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
    await expect(repository.saveVersions('carga', () => [replacement])).rejects.toThrow('mudou durante a carga');
    expect(names(calls)).not.toContain('version.update');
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
  const items = [{ id: item.id, versions: [{ version: 1, source: 'base_json' }] }];

  it('devolve o mesmo conteúdo que foi gravado', async () => {
    const [stored] = await fakePrisma({ rows: [row], items }).repository.findItems();
    expect(stored.latest).toEqual({ version: 1, source: 'base_json' });
    expect(stored.approved?.content).toEqual(content);
  });

  it('público fora do formato é erro, com o id do item, e não "vale para todos"', async () => {
    const { repository } = fakePrisma({ rows: [{ ...row, audience: { contratos: ['CLT'] } }], items });
    await expect(repository.findItems()).rejects.toThrow(item.id);
  });
});
