import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knowledgeItems, topics } from '../src/data/loader.js';
import type { KnowledgeItem } from '../src/domain/types.js';
import { assembleKnowledgeBase, currentKnowledgeBase, setKnowledgeBase, type KnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { setGenerator } from '../src/pipeline/pipeline.js';
import { ConversationMemory, EXPIRED_REPLY, memoryFor, TURN_WINDOW } from '../src/rag/memory.js';
import { TfidfRetriever, type SearchResult } from '../src/rag/retriever.js';
import { criarAppDeTeste, ids } from './helpers/app.js';
import { montarGeradorFalso } from './helpers/fake-chat.js';

// Depois de uma troca da base, o texto de uma versão que não vale mais não vai para o Claude pela memória da conversa.

const VALUE_ITEM = 'va-valor';
const VALUE_QUESTION = 'qual o valor do vale?';
/** Continuação sem nenhuma palavra da base */
const FOLLOW_UP = 'como falei, nesse caso?';
const TODAY = '2026-12-28';
const oldAnswer = knowledgeItems.find(({ id }) => id === VALUE_ITEM)!.respostaAprovada;

/** Não acha nada: a continuação só tem os itens da última resposta */
class EmptyRetriever extends TfidfRetriever {
  override async search(): Promise<SearchResult[]> {
    return [];
  }
}

const teste = criarAppDeTeste();
let original: KnowledgeBase;

const useItems = (items: readonly KnowledgeItem[]) =>
  setKnowledgeBase(assembleKnowledgeBase({ items, topics }, new EmptyRetriever(items)));
const itemsWith = (change: Partial<KnowledgeItem>) =>
  knowledgeItems.map((item) => (item.id === VALUE_ITEM ? { ...item, ...change } : item));

beforeEach(() => {
  original = currentKnowledgeBase();
});

afterEach(() => {
  setKnowledgeBase(original);
  setGenerator();
});

describe('conversa depois de uma troca da base', () => {
  /** Pergunta o valor, troca a base e continua; devolve tudo o que o Claude recebeu */
  async function promptsAfter(items: readonly KnowledgeItem[]) {
    const { gerador, resposta, texto } = montarGeradorFalso();
    setGenerator(gerador);
    const sessaoId = await teste.identificar('bruno');
    expect((await teste.enviar('bruno', VALUE_QUESTION, sessaoId)).camada).toBe(6);
    useItems(items);
    await teste.enviar('bruno', FOLLOW_UP, sessaoId);
    const calls = [...resposta.mock.calls, ...texto.mock.calls];
    expect(calls.length).toBeGreaterThan(0);
    return JSON.stringify(calls.map(([mensagens]) => mensagens.map(({ content }) => content)));
  }
  const inJson = (text: string) => JSON.stringify(text).slice(1, -1);

  it.each<[string, readonly KnowledgeItem[]]>([
    ['alterado', itemsWith({ respostaAprovada: 'Resposta nova.' })],
    ['retirado', knowledgeItems.filter(({ id }) => id !== VALUE_ITEM)],
  ])('item %s: a resposta antiga não vai; a pergunta vai', async (_case, items) => {
    const prompts = await promptsAfter(items);
    expect(prompts).toContain(VALUE_QUESTION);
    expect(prompts).toContain(EXPIRED_REPLY);
    expect(prompts).not.toContain(inJson(oldAnswer));
  });

  it('item igual, com outro alterado: a resposta continua na conversa', async () => {
    const items = knowledgeItems.map((item) => (item.id === 'va-operadora' ? { ...item, respostaAprovada: 'Outra.' } : item));
    const prompts = await promptsAfter(items);
    expect(prompts).toContain(inJson(oldAnswer));
    expect(prompts).not.toContain(EXPIRED_REPLY);
  });

  it('resposta do Claude: guarda a versão dos trechos enviados e das respostas anteriores que foram junto', async () => {
    const usedItem = 'va-admissao-valor';
    const { gerador } = montarGeradorFalso({
      resposta: async () => ({
        resposta: 'O valor é proporcional.',
        tema: 'Vale Alimentação / Refeição',
        confianca: 0.9,
        itensUsados: [usedItem],
      }),
    });
    setGenerator(gerador);
    const sessaoId = await teste.identificar('bruno');
    expect(ids(await teste.enviar('bruno', VALUE_QUESTION, sessaoId))).toEqual([VALUE_ITEM]);

    const saida = await teste.enviar('bruno', 'Se eu trabalhar só 15 dias, recebo o vale inteiro?', sessaoId);
    expect(saida.camada).toBe(7);
    expect(ids(saida)).toEqual([usedItem]);
    const last = (await memoryFor(sessaoId).turns()).at(-1)!;
    expect(Object.keys(last.itemVersions ?? {})).toEqual(expect.arrayContaining([VALUE_ITEM, usedItem]));
    for (const [id, version] of Object.entries(last.itemVersions ?? {})) {
      expect(version).toBe(currentKnowledgeBase().versions.get(id));
    }
  });
});

describe('versões na memória', () => {
  const current = new Map([['a', 'a1'], ['b', 'b1']]);
  const summarize = vi.fn<(turns: { replies: string[] }[], previous?: string) => Promise<{ text: string; costUsd: number }>>();

  beforeEach(() => {
    summarize.mockReset();
    summarize.mockResolvedValue({ text: 'Resumo.', costUsd: 0 });
  });

  it('sem saber a base em uso, nenhuma resposta que dependa de um item sai', async () => {
    const memory = new ConversationMemory([{ question: 'p', replies: ['r'], itemVersions: { a: 'a1' } }]);
    expect((await memory.asOf(TODAY).turns())[0].replies).toEqual([EXPIRED_REPLY]);
    expect((await memory.asOf(TODAY, current).turns())[0].replies).toEqual(['r']);
  });

  it('o resumo depende de todos os itens das respostas resumidas; com um alterado, sai inteiro', async () => {
    const memory = new ConversationMemory();
    const add = (itemVersions: Record<string, string>, versions = current) =>
      memory.add({ question: 'p', replies: ['r'], itemVersions }, summarize, TODAY, versions);
    await add({ a: 'a1' });
    await add({ b: 'b1' });
    for (let i = 1; i < TURN_WINDOW; i++) await add({});
    await add({});
    expect(summarize).toHaveBeenCalledTimes(2);
    expect(memory.summaryItemVersions).toEqual({ a: 'a1', b: 'b1' });
    expect(memory.asOf(TODAY, current).summary).toBe('Resumo.');

    const changed = new Map([['a', 'a1'], ['b', 'b2']]);
    expect(memory.asOf(TODAY, changed).summary).toBeUndefined();
    expect(await memory.asOf(TODAY, changed).itemVersions()).toEqual({});

    // O resumo seguinte é feito sem o anterior e não herda os itens dele
    await add({}, changed);
    expect(summarize.mock.calls[2][1]).toBeUndefined();
    expect(memory.summaryItemVersions).toEqual({});
  });

  it('resposta de versão antiga entra no resumo já sem o texto', async () => {
    const memory = new ConversationMemory([{ question: 'p', replies: ['texto antigo'], itemVersions: { a: 'a0' } }]);
    for (let i = 0; i < TURN_WINDOW; i++) await memory.add({ question: 'p', replies: ['r'] }, summarize, TODAY, current);
    expect(summarize.mock.calls[0][0].map(({ replies }) => replies)).toEqual([[EXPIRED_REPLY]]);
    expect(memory.summaryItemVersions).toEqual({});
  });
});
