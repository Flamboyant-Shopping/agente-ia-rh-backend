import { Embeddings } from '@langchain/core/embeddings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knowledgeItems, topics } from '../src/data/loader.js';
import type { KnowledgeItem } from '../src/domain/types.js';
import {
  assembleKnowledgeBase,
  currentKnowledgeBase,
  replaceKnowledgeBase,
  setKnowledgeBase,
  type KnowledgeBase,
} from '../src/knowledge/knowledge-base.js';
import { TfidfRetriever, type SearchResult } from '../src/rag/retriever.js';
import { criarAppDeTeste, ids } from './helpers/app.js';

// Base substituível: montagem por inteiro, troca de uma vez, recusa da base inválida e conversa que guardou um item.
// Os embeddings são falsos: nada é baixado.

const model = vi.hoisted(() => ({
  failure: undefined as Error | undefined,
  /** Segura a criação dos vetores, para outra coisa acontecer no meio */
  wait: undefined as Promise<void> | undefined,
}));

vi.mock('../src/rag/embeddings.js', () => ({ createEmbeddings: () => new FakeEmbeddings() }));

class FakeEmbeddings extends Embeddings {
  constructor() {
    super({});
  }

  async embedQuery() {
    return [1, 0];
  }

  async embedDocuments(texts: string[]) {
    await model.wait;
    if (model.failure) throw model.failure;
    return texts.map(() => [1, 0]);
  }
}

const logger = {
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
};

const VALUE_ITEM = 'va-valor';
const VALUE_QUESTION = 'qual o valor do vale?';
/** Continuação sem nenhuma palavra da base: só acha itens com a pergunta anterior */
const FOLLOW_UP = 'como falei, nesse caso?';

const answerOf = ({ items }: { items: readonly KnowledgeItem[] }) =>
  items.find(({ id }) => id === VALUE_ITEM)?.respostaAprovada;
const ORIGINAL_ANSWER = answerOf({ items: knowledgeItems })!;

/** Os itens dos arquivos com o item do valor alterado */
const itemsWith = (change: Partial<KnowledgeItem>) =>
  knowledgeItems.map((item) => (item.id === VALUE_ITEM ? { ...item, ...change } : item));
const contentWith = (change: Partial<KnowledgeItem>) => ({ items: itemsWith(change), topics });

const teste = criarAppDeTeste();
let original: KnowledgeBase;

beforeEach(() => {
  original = currentKnowledgeBase();
  model.failure = undefined;
  model.wait = undefined;
  logger.info.mockClear();
  logger.error.mockClear();
});

afterEach(() => setKnowledgeBase(original));

describe('troca da base', () => {
  it('itens, temas, termos e busca mudam juntos, num objeto que ninguém altera', async () => {
    const newTopics = topics.map((topic) =>
      topic.nome === 'Plano de Saúde' ? { ...topic, termos: [...topic.termos!, 'hapvida'] } : topic,
    );
    const data = { items: itemsWith({ respostaAprovada: 'Resposta nova.' }), topics: newTopics };
    expect(await replaceKnowledgeBase(data, logger)).toBe(true);

    const base = currentKnowledgeBase();
    expect(answerOf(base)).toBe('Resposta nova.');
    expect(base.topicKeywords.get('Plano de Saúde')).toContain('hapvida');
    expect(base.retriever).not.toBe(original.retriever);
    expect(Object.isFrozen(base)).toBe(true);
    expect(Object.isFrozen(base.items)).toBe(true);
    expect(Object.isFrozen(base.items[0].variacoes)).toBe(true);
    // A base anterior continua como era, para quem ainda a estiver usando
    expect(answerOf(original)).toBe(ORIGINAL_ANSWER);
    expect(logger.info).toHaveBeenLastCalledWith(expect.stringContaining('knowledge base replaced'));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a conversa e as rotas passam a usar a base nova', async () => {
    const sessaoId = await teste.identificar('bruno');
    await replaceKnowledgeBase(contentWith({ respostaAprovada: 'Resposta nova.' }), logger);

    const saida = await teste.enviar('bruno', VALUE_QUESTION, sessaoId);
    expect(saida.camada).toBe(6);
    expect(saida.respostas[0]).toContain('Resposta nova.');

    const { itens } = (await teste.requisitar({ method: 'GET', url: '/api/base' })).json() as { itens: KnowledgeItem[] };
    expect(answerOf({ items: itens })).toBe('Resposta nova.');
  });

  it('até a nova ficar pronta, vale a atual', async () => {
    let release = () => {};
    model.wait = new Promise((resolve) => (release = resolve));
    const replacement = replaceKnowledgeBase(contentWith({ respostaAprovada: 'Resposta nova.' }), logger, 'hibrido');
    const saida = await teste.perguntar('bruno', VALUE_QUESTION);
    expect(saida.respostas[0]).toContain(ORIGINAL_ANSWER);
    expect(currentKnowledgeBase()).toBe(original);

    release();
    expect(await replacement).toBe(true);
    expect(currentKnowledgeBase().retriever.name).toBe('hibrido');
    expect(answerOf(currentKnowledgeBase())).toBe('Resposta nova.');
  });

  it('trocas ao mesmo tempo rodam na ordem: vale a última pedida, mesmo que a primeira demore mais', async () => {
    let release = () => {};
    model.wait = new Promise((resolve) => (release = resolve));
    const first = replaceKnowledgeBase(contentWith({ respostaAprovada: 'Primeira.' }), logger, 'hibrido');
    const second = replaceKnowledgeBase(contentWith({ respostaAprovada: 'Segunda.' }), logger, 'tfidf');
    release();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(answerOf(currentKnowledgeBase())).toBe('Segunda.');
  });
});

describe('base que não pode entrar em uso', () => {
  it.each<[string, { items: unknown; topics: unknown }]>([
    ['sem nenhum item', { items: [], topics }],
    ['com id repetido', { items: [...knowledgeItems, knowledgeItems[0]], topics }],
    ['com campo inválido', contentWith({ revisadoEm: 'ontem' })],
    ['com tema que não existe', { items: knowledgeItems, topics: [] }],
    ['que não é uma lista', { items: 'base', topics }],
  ])('%s: a atual continua e o motivo vai para o log', async (_caso, data) => {
    expect(await replaceKnowledgeBase(data, logger)).toBe(false);
    expect(currentKnowledgeBase()).toBe(original);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toContain('the current one stays in use');
    expect(logger.error.mock.calls[0][0]).toContain('base.json');
  });

  it('falha ao montar a busca: a atual continua, e a troca seguinte funciona', async () => {
    model.failure = new Error('sem modelo');
    const data = contentWith({ respostaAprovada: 'Resposta nova.' });
    expect(await replaceKnowledgeBase(data, logger, 'embeddings')).toBe(false);
    expect(currentKnowledgeBase()).toBe(original);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('sem modelo'));

    model.failure = undefined;
    expect(await replaceKnowledgeBase(data, logger, 'embeddings')).toBe(true);
    expect(answerOf(currentKnowledgeBase())).toBe('Resposta nova.');
  });

  it('no híbrido sem o modelo de vetores, a base nova entra com a busca por palavras', async () => {
    model.failure = new Error('sem modelo');
    expect(await replaceKnowledgeBase(contentWith({ respostaAprovada: 'Resposta nova.' }), logger, 'hibrido')).toBe(true);
    expect(currentKnowledgeBase().retriever.name).toBe('tfidf');
    expect(answerOf(currentKnowledgeBase())).toBe('Resposta nova.');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('keyword search only'));
  });
});

describe('troca no meio de uma mensagem', () => {
  /** Conta as buscas e avisa a cada uma */
  class SpyRetriever extends TfidfRetriever {
    searches = 0;
    onSearch?: () => void;

    override search(...args: Parameters<TfidfRetriever['search']>) {
      this.searches++;
      this.onSearch?.();
      return super.search(...args);
    }
  }

  /**
   * Sozinha não acha nada; junto da pergunta anterior, acha o item do valor com similaridade perto de 0,63.
   * FOLLOW_UP não serve aqui: tem mais palavras fora da base e, junto da anterior, fica perto de 0,42, abaixo da
   * confiança mínima da camada 7 (0,5). Iria para a camada 8 mesmo sem nenhuma troca.
   */
  const SHORT_FOLLOW_UP = 'como falei, e isso?';

  /** Pergunta o valor do vale e continua a conversa; a base é trocada durante a primeira busca da continuação */
  async function replaceDuringFollowUp(items: readonly KnowledgeItem[]) {
    const retriever = new SpyRetriever(original.items);
    setKnowledgeBase(assembleKnowledgeBase(original, retriever));
    const nextRetriever = new SpyRetriever(items);
    const next = assembleKnowledgeBase({ items, topics }, nextRetriever);

    const sessaoId = await teste.identificar('bruno');
    expect(ids(await teste.enviar('bruno', VALUE_QUESTION, sessaoId))).toEqual([VALUE_ITEM]);

    retriever.searches = 0;
    retriever.onSearch = () => setKnowledgeBase(next);
    const during = await teste.enviar('bruno', SHORT_FOLLOW_UP, sessaoId);

    // A troca já valia, e mesmo assim a segunda busca (com a pergunta anterior) e a resposta saíram da base antiga
    expect(currentKnowledgeBase()).toBe(next);
    expect(retriever.searches).toBe(2);
    expect(nextRetriever.searches).toBe(0);
    expect(during.camada).toBe(7);
    expect(during.perguntaReescrita).toBe(`${VALUE_QUESTION} ${SHORT_FOLLOW_UP}`);
    expect(ids(during)).toEqual([VALUE_ITEM]);
    expect(during.respostas[0]).toContain(ORIGINAL_ANSWER);
    expect(during.respostas[0]).not.toContain('Resposta nova.');

    /** Envia a próxima mensagem e confere que só a base nova foi usada */
    async function sendNext(message: string) {
      const searchesBefore = nextRetriever.searches;
      const saida = await teste.enviar('bruno', message, sessaoId);
      expect(retriever.searches).toBe(2);
      expect(nextRetriever.searches).toBeGreaterThan(searchesBefore);
      expect(saida.respostas[0]).not.toContain(ORIGINAL_ANSWER);
      return saida;
    }
    return sendNext;
  }

  it('item alterado: a mensagem termina com a base em que começou; as próximas usam a nova', async () => {
    const sendNext = await replaceDuringFollowUp(itemsWith({ respostaAprovada: 'Resposta nova.' }));

    // A continuação usa o item guardado pela mensagem anterior, com o texto da base nova
    const followUp = await sendNext(SHORT_FOLLOW_UP);
    expect(ids(followUp)).toEqual([VALUE_ITEM]);
    expect(followUp.respostas[0]).toContain('Resposta nova.');

    const question = await sendNext(VALUE_QUESTION);
    expect(question.camada).toBe(6);
    expect(question.respostas[0]).toContain('Resposta nova.');
  });

  it('item removido: a mensagem em andamento ainda responde com ele; as próximas não', async () => {
    const sendNext = await replaceDuringFollowUp(knowledgeItems.filter(({ id }) => id !== VALUE_ITEM));

    // A mensagem em andamento guardou o id do item depois que ele saiu da base
    for (const message of [SHORT_FOLLOW_UP, VALUE_QUESTION]) {
      const saida = await sendNext(message);
      expect(saida.camada).toBe(8);
      expect(ids(saida)).toEqual([]);
    }
  });
});

describe('conversa que guardou um item da base anterior', () => {
  /** Não acha nada: a continuação só tem os itens da última resposta */
  class EmptyRetriever extends TfidfRetriever {
    override async search(): Promise<SearchResult[]> {
      return [];
    }
  }

  /** Pergunta o valor do vale, troca a base e continua a conversa */
  async function continueAfterReplacing(items: readonly KnowledgeItem[]) {
    const sessaoId = await teste.identificar('bruno');
    expect(ids(await teste.enviar('bruno', VALUE_QUESTION, sessaoId))).toEqual([VALUE_ITEM]);
    setKnowledgeBase(assembleKnowledgeBase({ items, topics }, new EmptyRetriever(items)));
    return teste.enviar('bruno', FOLLOW_UP, sessaoId);
  }

  it('item igual: a continuação ainda usa a última resposta', async () => {
    const saida = await continueAfterReplacing(knowledgeItems);
    expect(ids(saida)).toEqual([VALUE_ITEM]);
    expect(saida.respostas[0]).toContain(ORIGINAL_ANSWER);
  });

  it('item alterado: vale o texto da base atual', async () => {
    const saida = await continueAfterReplacing(itemsWith({ respostaAprovada: 'Resposta nova.' }));
    expect(ids(saida)).toEqual([VALUE_ITEM]);
    expect(saida.respostas[0]).toContain('Resposta nova.');
    expect(saida.respostas[0]).not.toContain(ORIGINAL_ANSWER);
  });

  it.each<[string, readonly KnowledgeItem[]]>([
    ['removido', knowledgeItems.filter(({ id }) => id !== VALUE_ITEM)],
    ['que deixou de ser do perfil', itemsWith({ publico: { contratos: ['PJ'] } })],
    ['que virou sensível', itemsWith({ sensivel: true })],
  ])('item %s: não é usado', async (_caso, items) => {
    const saida = await continueAfterReplacing(items);
    expect(saida.camada).toBe(8);
    expect(ids(saida)).toEqual([]);
    expect(saida.respostas[0]).not.toContain(ORIGINAL_ANSWER);
  });
});
