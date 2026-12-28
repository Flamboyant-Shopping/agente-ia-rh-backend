import { beforeEach, describe, expect, it } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import type { KnowledgeItem } from '../src/domain/types.js';
import { runCheck } from '../src/knowledge/knowledge-check.js';
import { LOAD_APPROVER, runLoad } from '../src/knowledge/knowledge-load.js';
import { contentHash, toItemData, toVersionContent } from '../src/knowledge/version-content.js';
import { MemoryKnowledgeRepository } from './helpers/memory-knowledge.js';

// Carga do base.json e conferência, com as tabelas em memória. As travas do banco só valem no servidor
// (docs/publicacao.md, seção 10); o texto da migration é conferido em knowledge-migration.test.ts.

const ITEM = 'va-valor';
let repository: MemoryKnowledgeRepository;
let output: string[];

const load = (write: boolean, items: readonly KnowledgeItem[] = knowledgeItems) => {
  output = [];
  return runLoad(repository, items, write, (line) => output.push(line));
};
const check = (items: readonly KnowledgeItem[] = knowledgeItems) => {
  output = [];
  return runCheck(repository, items, (line) => output.push(line));
};
const itemsWith = (change: Partial<KnowledgeItem>) =>
  knowledgeItems.map((item) => (item.id === ITEM ? { ...item, ...change } : item));
const versionsOf = (id: string) => repository.versions.filter(({ itemId }) => itemId === id);

/** Alguém muda o item por fora da carga: a aprovada sai e entra outra */
function changeManually(answer: string) {
  const [current] = versionsOf(ITEM);
  current.status = 'inactive';
  const content = { ...current.content, approvedAnswer: answer };
  repository.versions.push({
    ...current,
    id: 'manual',
    version: 2,
    status: 'approved',
    source: 'manual',
    content,
    contentHash: contentHash(content),
  });
}

beforeEach(() => {
  repository = new MemoryKnowledgeRepository();
});

describe('carga da base', () => {
  it('sem a opção de gravar, mostra tudo o que faria e não grava nada', async () => {
    expect(await load(false)).toBe(0);
    expect(repository.versions).toEqual([]);
    const text = output.join('\n');
    expect(text).toContain('SIMULAÇÃO');
    for (const { id } of knowledgeItems) expect(text).toContain(`- ${id}: item novo`);
    expect(text).toContain('--write');
  });

  it('grava os 16 itens aprovados pela carga, com a anotação "a validar" de quem tem', async () => {
    expect(await load(true)).toBe(0);
    expect(repository.versions).toHaveLength(16);
    for (const version of repository.versions) {
      expect(version).toMatchObject({ version: 1, status: 'approved', source: 'base_json', approvedBy: LOAD_APPROVER });
      expect(version.approvedAt).toBeInstanceOf(Date);
    }
    const notes = repository.versions.map(({ content }) => content.internalNote);
    expect(notes).toEqual(knowledgeItems.map(({ observacao }) => observacao ?? null));
    expect(notes.filter((note) => note?.startsWith('a validar'))).toHaveLength(14);
  });

  it('repetir a carga não muda nada', async () => {
    await load(true);
    const before = structuredClone(repository.versions);
    expect(await load(true)).toBe(0);
    expect(repository.versions).toEqual(before);
    expect(output.join('\n')).toContain('Iguais: 16.');
  });

  it('item diferente ganha outra versão, e a anterior fica inativa com o texto antigo', async () => {
    await load(true);
    const [{ content: original }] = versionsOf(ITEM);
    expect(await load(true, itemsWith({ respostaAprovada: 'Resposta nova.' }))).toBe(0);
    expect(repository.versions).toHaveLength(17);
    const [first, second] = versionsOf(ITEM);
    expect(first).toMatchObject({ version: 1, status: 'inactive', content: original });
    expect(second).toMatchObject({ version: 2, status: 'approved', content: { approvedAnswer: 'Resposta nova.' } });
    expect(output.join('\n')).toContain('Mudou: respostaAprovada');
  });

  it('item alterado por outra origem gera conflito: não é sobrescrito, e os outros são gravados', async () => {
    await load(true);
    changeManually('Texto do RH.');
    const items = itemsWith({ respostaAprovada: 'Texto do arquivo.' }).map((item) =>
      item.id === 'va-operadora' ? { ...item, respostaAprovada: 'Outra operadora.' } : item,
    );
    expect(await load(true, items)).toBe(1);
    expect(output.join('\n')).toContain(`- ${ITEM}: CONFLITO`);
    expect(versionsOf(ITEM)).toHaveLength(2);
    expect(versionsOf(ITEM)[1].content.approvedAnswer).toBe('Texto do RH.');
    expect(versionsOf('va-operadora')).toHaveLength(2);
  });

  it('um rascunho feito por outra origem também é conflito, e só quando o arquivo mudou', async () => {
    await load(true);
    repository.versions.push({ ...versionsOf(ITEM)[0], id: 'draft', version: 2, status: 'draft', source: 'manual' });
    expect(await load(true)).toBe(0);
    expect(await load(true, itemsWith({ respostaAprovada: 'Resposta nova.' }))).toBe(1);
    expect(versionsOf(ITEM)).toHaveLength(2);
  });

  it('alteração de outra origem com o mesmo conteúdo do arquivo não é conflito', async () => {
    await load(true);
    changeManually('Texto igual.');
    expect(await load(true, itemsWith({ respostaAprovada: 'Texto igual.' }))).toBe(0);
    expect(versionsOf(ITEM)).toHaveLength(2);
  });

  it('item que já mudou por fora da carga continua protegido, mesmo que a versão mais nova seja da carga', async () => {
    await load(true);
    changeManually('Texto do RH.');
    versionsOf(ITEM)[1].status = 'inactive';
    repository.versions.push({ ...versionsOf(ITEM)[0], id: 'carga-3', version: 3, status: 'approved' });
    expect(await load(true, itemsWith({ respostaAprovada: 'Texto do arquivo.' }))).toBe(1);
    expect(output.join('\n')).toContain('já foi alterado no banco por fora da carga');
    expect(versionsOf(ITEM)).toHaveLength(3);
  });

  it('depois de uma mudança por fora da carga, a ordem do banco fica, e o item novo do arquivo entra no fim', async () => {
    const added = knowledgeItems.find(({ id }) => id !== ITEM)!;
    const others = knowledgeItems.filter((item) => item !== added);
    await load(true, others);
    changeManually('Texto do RH.');
    expect(await load(true, knowledgeItems.filter(({ id }) => id !== ITEM))).toBe(0);
    const order = (await repository.findItems()).map(({ id }) => id);
    expect(order).toEqual([...others, added].map(({ id }) => id));
  });

  it('item inativado no banco não volta sozinho', async () => {
    await load(true);
    versionsOf(ITEM)[0].status = 'inactive';
    expect(await load(true)).toBe(1);
    expect(versionsOf(ITEM).map(({ status }) => status)).toEqual(['inactive']);
  });

  it('item que saiu do arquivo só gera aviso', async () => {
    await load(true);
    const before = structuredClone(repository.versions);
    expect(await load(true, knowledgeItems.filter(({ id }) => id !== ITEM))).toBe(0);
    expect(output.join('\n')).toContain(`- ${ITEM}: AVISO`);
    expect(repository.versions).toEqual(before);
  });

  it('guarda a ordem do arquivo e a acompanha, sem criar versão; quem saiu do arquivo vai para o fim', async () => {
    await load(true);
    const order = async () => (await repository.findItems()).map(({ id }) => id);
    expect(await order()).toEqual(knowledgeItems.map(({ id }) => id));

    const [first, ...others] = knowledgeItems;
    const reordered = [...others.slice(1), others[0]];
    expect(await check(reordered)).toBe(1);
    expect(output.join('\n')).toContain('ordem dos itens');
    expect(await load(false, reordered)).toBe(0);
    expect(output.join('\n')).toContain('mudam de lugar');
    expect(await load(true, reordered)).toBe(0);
    expect(await order()).toEqual([...reordered, first].map(({ id }) => id));
    expect(repository.versions).toHaveLength(16);
  });

  it('falha no meio: nada fica gravado e nada é anunciado', async () => {
    repository.failOnItem = knowledgeItems[8].id;
    await expect(load(true)).rejects.toThrow('falha no banco');
    expect(repository.versions).toEqual([]);
    expect(output).toEqual([]);
  });
});

describe('conferência com o base.json', () => {
  beforeEach(() => load(true));

  it('depois da carga, não aponta nada', async () => {
    expect(await check()).toBe(0);
    expect(output.at(-1)).toContain('Conferência aprovada');
  });

  // Todos os campos do item, menos o id
  it.each<[keyof KnowledgeItem, unknown]>([
    ['area', 'RH'],
    ['tema', 'Plano de Saúde'],
    ['perguntaPrincipal', 'Outra pergunta?'],
    ['variacoes', [...knowledgeItems.find(({ id }) => id === ITEM)!.variacoes].reverse()],
    ['respostaAprovada', 'Outra resposta.'],
    ['publico', { contratos: ['CLT'] }],
    ['sensivel', true],
    ['responsavelRevisao', 'Outra área'],
    ['revisadoEm', '2026-10-22'],
    ['observacao', undefined],
  ])('aponta a diferença no campo %s, e a carga cria outra versão', async (field, value) => {
    const items = itemsWith({ [field]: value });
    expect(await check(items)).toBe(1);
    const differences = output.filter((line) => line.startsWith('- '));
    expect(differences).toHaveLength(1);
    expect(differences[0]).toContain(`${ITEM}, campo ${field}:`);

    await load(true, items);
    expect(await check(items)).toBe(0);
  });

  it('o teste acima cobre todos os campos do base.json', () => {
    const fields = new Set(knowledgeItems.flatMap((item) => Object.keys(item)));
    expect([...fields].sort()).toEqual(
      [
        'area', 'id', 'observacao', 'perguntaPrincipal', 'publico', 'respostaAprovada', 'responsavelRevisao',
        'revisadoEm', 'sensivel', 'tema', 'variacoes',
      ].sort(),
    );
  });

  it('aponta item ausente, sem versão aprovada, a mais no banco e hash que não bate', async () => {
    versionsOf('va-operadora')[0].status = 'inactive';
    versionsOf('va-ferias')[0].contentHash = '0'.repeat(64);
    repository.versions = repository.versions.filter(({ itemId }) => itemId !== 'va-modalidade');
    expect(await check(knowledgeItems.filter(({ id }) => id !== ITEM))).toBe(1);
    expect(output.filter((line) => line.startsWith('- ')).sort()).toEqual([
      expect.stringContaining('va-ferias: o hash gravado'),
      expect.stringContaining('va-modalidade: não está no banco'),
      expect.stringContaining('va-operadora: está no banco sem versão aprovada'),
      expect.stringContaining(`${ITEM}: está aprovado no banco e não está no base.json`),
    ]);
  });

  it('com as tabelas vazias, aponta os 16 itens', async () => {
    repository.versions = [];
    expect(await check()).toBe(1);
    expect(output.filter((line) => line.includes('não está no banco'))).toHaveLength(16);
  });
});

describe('conteúdo da versão', () => {
  it('do item para a versão e de volta, nada muda', () => {
    for (const item of knowledgeItems) expect(toItemData(item.id, toVersionContent(item))).toEqual(item);
  });

  it('público com campo desconhecido é erro na volta, e não "vale para todos"', () => {
    const content = toVersionContent(knowledgeItems[0]);
    expect(() => toItemData('x', { ...content, audience: { contratos: ['CLT'] } as never })).toThrow();
  });

  it('o hash não depende da ordem das chaves do público, que o banco não preserva', () => {
    const content = toVersionContent(knowledgeItems.find(({ id }) => id === 'ps-cen1')!);
    const { contractTypes, levels } = content.audience;
    expect(contentHash({ ...content, audience: { contractTypes, levels } })).toBe(contentHash(content));
    expect(contentHash({ ...content, audience: { levels } })).not.toBe(contentHash(content));
  });
});
