import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Embeddings } from '@langchain/core/embeddings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knowledgeItems } from '../src/data/loader.js';
import type { SearchQuestion } from '../src/evaluation/search-measure.js';
import { currentKnowledgeBase, setKnowledgeBase, type KnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { FileKnowledgeCopy } from '../src/knowledge/knowledge-copy.js';
import { parseManageCommand, runManage } from '../src/knowledge/knowledge-manage.js';
import { KnowledgeSync } from '../src/knowledge/knowledge-sync.js';
import { CommandRefusal } from '../src/knowledge/knowledge-versions.js';
import { setGenerator } from '../src/pipeline/pipeline.js';
import { logFields } from '../src/routes/chat.js';
import { findPersonalData } from '../src/security/personal-data-check.js';
import { criarAppDeTeste } from './helpers/app.js';
import { montarGeradorFalso } from './helpers/fake-chat.js';
import { MemoryPublishedKnowledge } from './helpers/memory-published-knowledge.js';
import { MemoryVersionRepository } from './helpers/memory-versions.js';

// Comandos de rascunho e aprovação, com as tabelas em memória e os embeddings falsos. O resultado dos limites é escolhido
// em cada teste: a conta de verdade está em evaluation-rules.test.ts.

const limits = vi.hoisted(() => ({ met: true }));

vi.mock('../src/evaluation/search-limits.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/evaluation/search-limits.js')>()),
  checkSearchLimits: () => [{ label: 'Limite de teste', required: '1', actual: '0', passed: limits.met }],
}));

/** Uso do modelo: quantas vezes foi criado ou chamado, e se falha ao carregar */
const model = vi.hoisted(() => ({ uses: 0, fails: false }));

/** Um vetor por texto, que depende das letras */
class FakeEmbeddings extends Embeddings {
  constructor() {
    super({});
    model.uses++;
  }

  async embedQuery(text: string) {
    model.uses++;
    if (model.fails) throw new Error('o modelo não carregou');
    const vector: number[] = new Array(384).fill(0);
    for (const [index, letter] of [...text].entries()) vector[(letter.charCodeAt(0) * 7 + index) % vector.length] += 0.01;
    return vector.map(Math.fround);
  }

  async embedDocuments(texts: string[]) {
    return Promise.all(texts.map((text) => this.embedQuery(text)));
  }
}

vi.mock('../src/rag/embeddings.js', () => ({ createEmbeddings: () => new FakeEmbeddings() }));

const ITEM = 'va-valor';
const NEW_ITEM = 'va-zepelim';
const original = knowledgeItems.find(({ id }) => id === ITEM)!;
const PEOPLE = ['--written-by', 'Pessoa Um', '--approved-by', 'Pessoa Dois'];
const questions: SearchQuestion[] = [
  { id: 'Q1', categoria: 'teste', perfilId: 'bruno', pergunta: 'qual o valor do vale?', esperado: ITEM },
  { id: 'Q2', categoria: 'teste', perfilId: 'bruno', pergunta: 'Como funciona o zepelim?', esperado: null },
];

let versions: MemoryVersionRepository;
let published: MemoryPublishedKnowledge;
let file: string;
let output: string[];
let warnings: string[];
let questionReads: number;

/** Roda um comando como no terminal */
async function run(...args: string[]): Promise<number> {
  output = [];
  warnings = [];
  published.items = versions.publishedItems();
  return runManage(parseManageCommand(args), {
    versions,
    published,
    readDraftFile: () => file,
    readQuestions: () => {
      questionReads++;
      return questions;
    },
    print: (line) => output.push(line),
    warn: (line) => warnings.push(line),
  });
}

function draft(change: object, ...options: string[]) {
  file = JSON.stringify({ ...original, ...change });
  return run('draft', '--file', 'rascunho.json', ...options);
}
const text = () => output.join('\n');
const warned = () => warnings.join('\n');
const statuses = (itemId = ITEM) => versions.versionsOf(itemId).map(({ version, status }) => `${version} ${status}`);

beforeEach(() => {
  limits.met = true;
  model.uses = 0;
  model.fails = false;
  questionReads = 0;
  versions = new MemoryVersionRepository();
  published = new MemoryPublishedKnowledge();
});

describe('argumentos', () => {
  it.each<[string, string[]]>([
    ['sem comando', []],
    ['comando desconhecido', ['delete', ITEM]],
    ['sem o item', ['preview']],
    ['opção desconhecida', ['list', '--force']],
    ['opção de outro comando', ['preview', ITEM, '--replace-draft']],
    ['argumento a mais', ['history', ITEM, 'outro']],
    ['sem quem aprovou', ['approve', ITEM, '--written-by', 'Pessoa Um']],
    ['nome vazio', ['approve', ITEM, '--written-by', ' ', '--approved-by', 'Pessoa Dois']],
    ['motivo do limite vazio', ['approve', ITEM, ...PEOPLE, '--override-limits', ' ']],
    ['inativar sem motivo', ['inactivate', ITEM, '--by', 'Pessoa Um']],
    ['motivo do limite vazio, na inativação', ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'x', '--override-limits', '']],
    ['sem prévia e sem o motivo dela', ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'x', '--skip-preview']],
    ['motivo de não ter prévia vazio', ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'x', '--skip-preview', '']],
    ['motivo de não ter prévia só com espaços', ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'x', '--skip-preview', '  ']],
    ['sem prévia e sem quem inativou', ['inactivate', ITEM, '--reason', 'x', '--skip-preview', 'y']],
    ['aprovar sem prévia', ['approve', ITEM, ...PEOPLE, '--skip-preview', 'y']],
    ['descartar sem o item',['discard', '--confirm']],
    ['versão que não é número',['restore', ITEM, '--version', 'última']],
  ])('%s: recusa antes de abrir o banco', (_case, args) => {
    expect(() => parseManageCommand(args)).toThrow(CommandRefusal);
  });

  it.each(['Pessoa Um', ' pessoa  um ', 'PÊSSOA UM'])('quem escreveu e quem aprovou não podem ser a mesma pessoa: "%s"', (name) => {
    const args = ['approve', ITEM, '--written-by', 'Pessoa Um', '--approved-by', name];
    expect(() => parseManageCommand(args)).toThrow('pessoas diferentes');
  });
});

describe('rascunho', () => {
  it('versão nova de um item: a aprovada não muda', async () => {
    expect(await draft({ respostaAprovada: 'Texto novo.', validUntil: '2999-12-31' })).toBe(0);
    expect(statuses()).toEqual(['2 draft', '1 approved']);
    expect(versions.versionsOf(ITEM)[0]).toMatchObject({
      source: 'manual',
      validUntil: '2999-12-31',
      approvedBy: null,
      content: { approvedAnswer: 'Texto novo.' },
    });
  });

  it('item novo entra depois de todos os outros', async () => {
    expect(await draft({ id: NEW_ITEM })).toBe(0);
    expect(versions.items.at(-1)).toMatchObject({ id: NEW_ITEM, position: knowledgeItems.length });
    expect(statuses(NEW_ITEM)).toEqual(['1 draft']);
  });

  it('com outro rascunho do mesmo item, avisa e só substitui com a opção', async () => {
    await draft({ respostaAprovada: 'Primeiro.' });
    expect(await draft({ respostaAprovada: 'Segundo.' })).toBe(1);
    expect(warned()).toContain('--replace-draft');
    expect(versions.versionsOf(ITEM)[0].content.approvedAnswer).toBe('Primeiro.');

    expect(await draft({ respostaAprovada: 'Segundo.' }, '--replace-draft')).toBe(0);
    expect(statuses()).toEqual(['2 draft', '1 approved']);
    expect(versions.versionsOf(ITEM)[0].content.approvedAnswer).toBe('Segundo.');
  });

  it.each<[string, object]>([
    ['igual à versão aprovada', {}],
    ['com campo desconhecido', { aprovado: true }],
    ['com público escrito errado', { publico: { contrato: ['CLT'] } }],
    ['com tema que não existe', { tema: 'Inventado' }],
    ['com id fora do formato', { id: 'Vale Novo' }],
    ['com data que não existe', { revisadoEm: '2026-02-30' }],
    ['com prazo que não é data', { validUntil: 'sempre' }],
  ])('%s: recusa e não grava', async (_case, change) => {
    expect(await draft(change)).toBe(1);
    expect(versions.writes).toBe(0);
  });

  it('arquivo que não é JSON é recusado; com BOM, é aceito', async () => {
    file = '{ "id": ';
    expect(await run('draft', '--file', '-')).toBe(1);
    file = `\uFEFF${JSON.stringify({ ...original, respostaAprovada: 'Texto novo.' })}`;
    expect(await run('draft', '--file', '-')).toBe(0);
  });

  it('com outra gravação em andamento, para com erro', async () => {
    versions.locked = true;
    await expect(draft({ respostaAprovada: 'Texto novo.' })).rejects.toThrow('em andamento');
  });
});

describe('prévia', () => {
  it('mostra o que muda no item e nas perguntas e não grava nada, nem vetores', async () => {
    await draft({ id: NEW_ITEM, perguntaPrincipal: 'Como funciona o zepelim?', variacoes: [], respostaAprovada: 'Voando.' });
    const before = structuredClone(versions.items);
    expect(await run('preview', NEW_ITEM)).toBe(0);
    expect(text()).toContain('não tem versão aprovada');
    expect(text()).toContain('Perguntas da avaliação: 2.');
    expect(text()).toMatch(/- Q2 "Como funciona o zepelim\?" \(esperado: sem certeza\)\n {4}era: .*\n {4}agora: .*va-zepelim/);
    expect(text()).toContain('Nenhum limite seria descumprido');
    expect(versions.items).toEqual(before);
    expect(published.models).toEqual([]);
    expect(published.embeddings).toEqual([]);
  });

  it('versão nova: mostra só os campos que mudaram', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    await run('preview', ITEM);
    expect(text()).toContain('- respostaAprovada');
    expect(text()).toContain('agora: "Texto novo."');
    expect(text()).not.toContain('- perguntaPrincipal');
    expect(text()).toContain('Mudaram: 0.');
  });

  it('com limite descumprido, diz qual e sai com 1', async () => {
    limits.met = false;
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('preview', ITEM)).toBe(1);
    expect(text()).toContain('Limite de teste: 0 → 0, limite 1: DESCUMPRIDO');
  });

  it('sem rascunho ou com o prazo vencido, recusa', async () => {
    expect(await run('preview', ITEM)).toBe(1);
    expect(warned()).toContain('não tem rascunho');
    await draft({ validUntil: '2020-01-01' });
    expect(await run('preview', ITEM)).toBe(1);
    expect(warned()).toContain('2020-01-01');
  });
});

describe('aprovação', () => {
  it('a versão anterior fica inativa, e a nova guarda quem escreveu e quem aprovou', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('approve', ITEM, ...PEOPLE)).toBe(0);
    expect(statuses()).toEqual(['2 approved', '1 inactive']);
    expect(versions.versionsOf(ITEM)[0]).toMatchObject({
      writtenBy: 'Pessoa Um',
      approvedBy: 'Pessoa Dois',
      limitOverrideReason: null,
    });
  });

  it('com limite descumprido, só aprova com a opção, e o motivo fica no histórico', async () => {
    limits.met = false;
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('approve', ITEM, ...PEOPLE)).toBe(1);
    expect(warned()).toContain('--override-limits');
    expect(statuses()).toEqual(['2 draft', '1 approved']);

    expect(await run('approve', ITEM, ...PEOPLE, '--override-limits', 'Texto obrigatório por lei.')).toBe(0);
    await run('history', ITEM);
    expect(text()).toContain('Motivo: Texto obrigatório por lei.');
  });

  it('com os limites cumpridos, o motivo informado não é registrado', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('approve', ITEM, ...PEOPLE, '--override-limits', 'Por garantia.')).toBe(0);
    expect(versions.versionsOf(ITEM)[0].limitOverrideReason).toBeNull();
  });

  it.each<[string, () => void]>([
    ['o rascunho foi trocado', () => (versions.versionsOf(ITEM)[0].id = 'outro')],
    ['o texto do rascunho mudou', () => (versions.versionsOf(ITEM)[0].content.approvedAnswer = 'Outro.')],
    ['outro item mudou', () => (versions.versionsOf('va-operadora')[0].id = 'outra')],
  ])('se durante a prévia %s, nada é aprovado', async (_case, change) => {
    await draft({ respostaAprovada: 'Texto novo.' });
    versions.beforeDecision = change;
    expect(await run('approve', ITEM, ...PEOPLE)).toBe(1);
    expect(warned()).toContain('mudou durante a prévia');
    expect(statuses()).toEqual(['2 draft', '1 approved']);
  });
});

describe('descartar um rascunho', () => {
  it('sem --confirm, só mostra qual é', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('discard', ITEM)).toBe(1);
    expect(text()).toContain('Rascunho da versão 2');
    expect(text()).toContain('agora: "Texto novo."');
    expect(warned()).toContain('--confirm');
    expect(statuses()).toEqual(['2 draft', '1 approved']);
  });

  it('com --confirm, mostra e apaga só o rascunho', async () => {
    await draft({ respostaAprovada: 'Segunda.' });
    await run('approve', ITEM, ...PEOPLE);
    await draft({ respostaAprovada: 'Terceira.' });
    const kept = structuredClone(versions.versionsOf(ITEM).slice(1));
    expect(await run('discard', ITEM, '--confirm')).toBe(0);
    expect(text()).toContain('agora: "Terceira."');
    expect(versions.versionsOf(ITEM)).toEqual(kept);
  });

  it('item novo, que só tinha o rascunho, sai da lista', async () => {
    await draft({ id: NEW_ITEM });
    expect(await run('discard', NEW_ITEM, '--confirm')).toBe(0);
    expect(versions.items.map(({ id }) => id)).toEqual(knowledgeItems.map(({ id }) => id));
  });

  it('sem rascunho, recusa: nunca toca na aprovada nem na inativa', async () => {
    expect(await run('discard', ITEM, '--confirm')).toBe(1);
    await run('inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'Teste.');
    expect(await run('discard', ITEM, '--confirm')).toBe(1);
    expect(statuses()).toEqual(['1 inactive']);
  });

  it('se o rascunho for trocado durante o comando, nada é apagado', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    versions.beforeDecision = () => (versions.versionsOf(ITEM)[0].id = 'outro');
    expect(await run('discard', ITEM, '--confirm')).toBe(1);
    expect(warned()).toContain('foi trocado');
    expect(statuses()).toEqual(['2 draft', '1 approved']);
  });
});

describe('inativar sem prévia, na emergência', () => {
  const INACTIVATE = ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'O valor está errado.'];
  const SKIP = [...INACTIVATE, '--skip-preview', 'O modelo não carrega.'];

  it('inativa sem usar o modelo nem ler as perguntas, mesmo com o modelo quebrado, e avisa que a busca não foi conferida', async () => {
    model.fails = true;
    limits.met = false;
    expect(await run(...SKIP)).toBe(0);
    expect(model.uses).toBe(0);
    expect(questionReads).toBe(0);
    expect(versions.versionsOf(ITEM)[0]).toMatchObject({
      status: 'inactive',
      inactivatedBy: 'Pessoa Um',
      inactivationReason: 'O valor está errado.',
      inactivationOverrideReason: null,
      previewSkipReason: 'O modelo não carrega.',
    });
    expect(warned()).toContain('a busca NÃO foi conferida');
    expect(warned()).toContain(`manage-knowledge-base.js preview ${ITEM} --without-item`);
  });

  it('no histórico, aparece como inativada sem prévia, e não como limite descumprido', async () => {
    await run(...SKIP);
    await run('history', ITEM);
    expect(text()).toContain('inativada por Pessoa Um. Motivo: O valor está errado.');
    expect(text()).toContain('inativada SEM PRÉVIA: a busca não foi conferida. Motivo: O modelo não carrega.');
    expect(text()).not.toContain('limite da busca descumprido');
  });

  it('não pode ser usada junto com --override-limits', () => {
    expect(() => parseManageCommand([...SKIP, '--override-limits', 'Motivo.'])).toThrow('não podem ser usadas juntas');
  });

  it('o último item em vigor não sai, nem se ficar sozinho durante o comando', async () => {
    const onlyItem = () => (versions.items = versions.items.filter(({ id }) => id === ITEM));
    versions.beforeDecision = onlyItem;
    expect(await run(...SKIP)).toBe(1);
    versions.beforeDecision = undefined;
    expect(await run(...SKIP)).toBe(1);
    expect(warned()).toContain('é o único em vigor');
    expect(statuses()).toEqual(['1 approved']);
  });

  it('se a versão aprovada for trocada no meio, nada é inativado; mudança em outro item não impede', async () => {
    versions.beforeDecision = () => (versions.versionsOf(ITEM)[0].id = 'outra');
    expect(await run(...SKIP)).toBe(1);
    expect(warned()).toContain('mudou durante o comando');
    expect(statuses()).toEqual(['1 approved']);

    versions.beforeDecision = () => (versions.versionsOf('va-operadora')[0].id = 'outra');
    expect(await run(...SKIP)).toBe(0);
  });

  it('no inactivate normal, se o modelo não carregar, nada muda e a mensagem cita --skip-preview', async () => {
    model.fails = true;
    await expect(run(...INACTIVATE)).rejects.toThrow('o modelo não carregou');
    expect(warned()).toContain('--skip-preview');
    expect(versions.writes).toBe(0);
  });

  it('depois, preview --without-item mede a base atual, comparada com a que tinha o item', async () => {
    await run(...SKIP);
    const before = structuredClone(versions.items);
    expect(await run('preview', ITEM, '--without-item')).toBe(0);
    expect(model.uses).toBeGreaterThan(0);
    expect(text()).toContain('já está inativo');
    expect(text()).toContain('base com o item → base atual');
    expect(text()).toMatch(/fora da base atual.* \(1\):\n- Q1 .*\(esperava: va-valor\)/);
    expect(text()).toMatch(/era: .*va-valor(,|$)/m);
    expect(text()).not.toMatch(/agora:.*va-valor(,|$)/m);
    limits.met = false;
    expect(await run('preview', ITEM, '--without-item')).toBe(1);
    expect(versions.items).toEqual(before);
  });

  it('item que nunca esteve em vigor não tem o que comparar', async () => {
    await draft({ id: NEW_ITEM });
    expect(await run('preview', NEW_ITEM, '--without-item')).toBe(1);
    expect(warned()).toContain('nunca esteve em vigor');
  });
});

describe('inativar, devolver e consultar', () => {
  const INACTIVATE = ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'Benefício encerrado.'];

  it('inativar roda a prévia e guarda o nome e o motivo', async () => {
    expect(await run(...INACTIVATE)).toBe(0);
    expect(text()).toContain('Perguntas da avaliação: 2.');
    expect(versions.versionsOf(ITEM)[0]).toMatchObject({
      status: 'inactive',
      inactivatedBy: 'Pessoa Um',
      inactivationReason: 'Benefício encerrado.',
      inactivationOverrideReason: null,
    });
    expect(await run(...INACTIVATE)).toBe(1);
  });

  it('com limite descumprido, só inativa com a opção, e o motivo fica no histórico, junto com o da aprovação', async () => {
    limits.met = false;
    await draft({ respostaAprovada: 'Texto novo.' });
    await run('approve', ITEM, ...PEOPLE, '--override-limits', 'Motivo da aprovação.');
    expect(await run(...INACTIVATE)).toBe(1);
    expect(text()).toContain('DESCUMPRIDO');
    expect(warned()).toContain('--override-limits');
    expect(statuses()).toEqual(['2 approved', '1 inactive']);

    expect(await run(...INACTIVATE, '--override-limits', 'O texto está errado.')).toBe(0);
    expect(statuses()).toEqual(['2 inactive', '1 inactive']);
    await run('history', ITEM);
    expect(text()).toContain('aprovada com limite da busca descumprido. Motivo: Motivo da aprovação.');
    expect(text()).toContain('inativada com limite da busca descumprido. Motivo: O texto está errado.');
  });

  it('a prévia sem o item separa as perguntas que o esperavam e não grava nada', async () => {
    const before = structuredClone(versions.items);
    expect(await run('preview', ITEM, '--without-item')).toBe(0);
    expect(text()).toMatch(/esperavam um item fora da nova base.* \(1\):\n- Q1 .*\(esperava: va-valor\): (certo|ERRADO|ERRO GRAVE)/);
    expect(text()).not.toMatch(/agora:.*va-valor(,|$)/m);
    expect(text()).toContain('Nada foi gravado.');
    limits.met = false;
    expect(await run('preview', ITEM, '--without-item')).toBe(1);
    expect(versions.items).toEqual(before);
    expect(published.embeddings).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['o item ganhou outra versão', () => (versions.versionsOf(ITEM)[0].id = 'outra')],
    ['outro item mudou', () => (versions.versionsOf('va-operadora')[0].id = 'outra')],
  ])('se durante a prévia %s, nada é inativado', async (_case, change) => {
    versions.beforeDecision = change;
    expect(await run(...INACTIVATE)).toBe(1);
    expect(warned()).toMatch(/mudou durante (a prévia|o comando)/);
    expect(statuses()).toEqual(['1 approved']);
  });

  it('o último item em vigor não pode ser inativado', async () => {
    versions.items = versions.items.filter(({ id }) => id === ITEM);
    expect(await run('inactivate', ITEM, '--by', 'Pessoa Um', '--reason', 'Teste.')).toBe(1);
    expect(statuses()).toEqual(['1 approved']);
  });

  it('devolver cria um rascunho com o conteúdo antigo, que ainda precisa de aprovação', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    await run('approve', ITEM, ...PEOPLE);
    expect(await run('restore', ITEM, '--version', '1')).toBe(0);
    expect(statuses()).toEqual(['3 draft', '2 approved', '1 inactive']);
    expect(versions.versionsOf(ITEM)[0].content.approvedAnswer).toBe(original.respostaAprovada);

    expect(await run('restore', ITEM, '--version', '1')).toBe(1);
    expect(await run('approve', ITEM, ...PEOPLE)).toBe(0);
    await run('history', ITEM);
    expect(text()).toContain('mesmo conteúdo da versão 1');
    expect(text()).toContain('substituída por outra versão');
    expect(text()).toContain('escrita por Pessoa Um');
  });

  it('só uma versão inativa pode ser devolvida', async () => {
    expect(await run('restore', ITEM, '--version', '1')).toBe(1);
    expect(await run('restore', ITEM, '--version', '9')).toBe(1);
    expect(versions.writes).toBe(0);
  });

  it('a lista mostra todos os itens, com a versão em vigor e o rascunho', async () => {
    await draft({ respostaAprovada: 'Texto novo.' });
    expect(await run('list')).toBe(0);
    expect(output).toHaveLength(knowledgeItems.length);
    expect(text()).toMatch(/va-valor \| .* \| versão 1 aprovada, sem prazo \| rascunho: versão 2/);
  });

  it('uma versão sai no formato do arquivo de rascunho, sem mais nada na saída', async () => {
    expect(await run('history', ITEM, '--version', '1')).toBe(0);
    expect(JSON.parse(text())).toEqual(original);
  });
});

describe('aviso de dado pessoal', () => {
  it.each<[string, string]>([
    ['CPF', 'Fale com 123.456.789-09.'],
    ['telefone', 'Ligue para (62) 99999-8888.'],
    ['e-mail', 'Escreva para pessoa@exemplo.com.br.'],
    ['data', 'Nasceu em 12/03/1990.'],
    ['data', 'Nasceu em 1/2/1990.'],
    ['data', 'Nasceu em 12 de março de 1990.'],
    ['data', 'Nasceu em 1990-03-12.'],
  ])('%s em "%s"', (kind, sample) => {
    expect(findPersonalData(sample).join()).toContain(kind);
  });

  it.each(['O valor é R$ 1.500,00.', 'O pagamento sai no dia 15.', 'Vale de 1/3 das férias.'])('nada em "%s"', (sample) => {
    expect(findPersonalData(sample)).toEqual([]);
  });

  it('todos os comandos avisam, sem mostrar o valor e sem impedir', async () => {
    const email = 'pessoa@exemplo.com.br';
    expect(await draft({ respostaAprovada: `Escreva para ${email}.` })).toBe(0);
    expect(warned()).toContain('respostaAprovada: e-mail');
    for (const args of [
      ['list'],
      ['history', ITEM],
      ['history', ITEM, '--version', '2'],
      ['preview', ITEM],
      ['approve', ITEM, ...PEOPLE],
      ['preview', ITEM, '--without-item'],
      ['inactivate', ITEM, '--by', 'Pessoa Um', '--reason', `Pedido de ${email}`],
      ['restore', ITEM, '--version', '2'],
      ['discard', ITEM, '--confirm'],
    ]) {
      expect(await run(...args), args[0]).toBe(0);
      expect(warned(), args[0]).toContain('e-mail');
      expect(warned(), args[0]).not.toContain(email);
    }
  });
});

describe('um rascunho nunca chega ao atendimento', () => {
  const MARKER = 'zzmarcadorzz';
  const teste = criarAppDeTeste();
  let base: KnowledgeBase;
  let folder: string;

  beforeEach(async () => {
    base = currentKnowledgeBase();
    folder = await mkdtemp(join(tmpdir(), 'drafts-'));
  });

  afterEach(async () => {
    setKnowledgeBase(base);
    setGenerator();
    await rm(folder, { recursive: true, force: true });
  });

  it('o marcador não aparece no chat, em /api/base, no prompt, no log nem na cópia; aprovado, aparece', async () => {
    const marked = {
      perguntaPrincipal: `${original.perguntaPrincipal} ${MARKER}`,
      variacoes: [...original.variacoes, MARKER],
      respostaAprovada: `${original.respostaAprovada} ${MARKER}`,
      observacao: MARKER,
    };
    expect(await draft(marked)).toBe(0);
    expect(await draft({ ...marked, id: NEW_ITEM })).toBe(0);

    const log: string[] = [];
    const write = (message: string) => log.push(message);
    const copy = new FileKnowledgeCopy(join(folder, 'knowledge-base.json'));
    published.items = versions.publishedItems();
    const sync = new KnowledgeSync({
      repository: () => published,
      copy,
      maxAgeMs: 60 * 60_000,
      logger: { info: write, warn: write, error: write },
    });
    const { gerador, resposta, texto } = montarGeradorFalso();

    /** Tudo o que sai da API numa conversa que passa pelas camadas 6 e 7 */
    async function everythingOut() {
      const outputs: unknown[] = [];
      const sessaoId = await teste.identificar('bruno');
      for (const question of ['qual o valor do vale?', 'Se eu trabalhar só 15 dias, recebo o vale inteiro?', 'como falei, nesse caso?']) {
        const saida = await teste.enviar('bruno', question, sessaoId);
        outputs.push(saida.respostas, saida.itensUsados, logFields('bruno', saida, 1));
      }
      expect(resposta).toHaveBeenCalled();
      const prompts = [...resposta.mock.calls, ...texto.mock.calls].map(([mensagens]) => mensagens.map(({ content }) => content));
      const routes = await Promise.all(
        ['/api/base', '/api/base?perfilId=bruno', '/api/health'].map(async (url) => (await teste.requisitar({ method: 'GET', url })).body),
      );
      return JSON.stringify([outputs, prompts, routes, log, await readFile(copy.path, 'utf8')]);
    }

    await sync.start();
    setGenerator(gerador);
    const withDraft = await everythingOut();
    expect(withDraft).not.toContain(MARKER);
    expect(withDraft).not.toContain(NEW_ITEM);

    // Prova de que o teste veria o marcador: depois da aprovação, ele aparece
    await run('approve', ITEM, ...PEOPLE);
    published.items = versions.publishedItems();
    await sync.sync();
    const approved = await everythingOut();
    expect(approved).toContain(MARKER);
    expect(approved).not.toContain(NEW_ITEM);
    expect(log.join('\n')).not.toContain(MARKER);
    await sync.stop();
  });
});
