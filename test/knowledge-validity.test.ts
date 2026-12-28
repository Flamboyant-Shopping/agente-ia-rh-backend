import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findEmployee, knowledgeItems, topics } from '../src/data/loader.js';
import type { Employee, KnowledgeItem } from '../src/domain/types.js';
import {
  assembleKnowledgeBase,
  currentKnowledgeBase,
  knowledgeOn,
  setKnowledgeBase,
  type KnowledgeBase,
} from '../src/knowledge/knowledge-base.js';
import { messages } from '../src/pipeline/messages.js';
import { setGenerator } from '../src/pipeline/pipeline.js';
import { ConversationMemory, EXPIRED_REPLY, TURN_WINDOW } from '../src/rag/memory.js';
import { ExcludingRetriever, HybridRetriever, TfidfRetriever, type Retriever, type SearchResult } from '../src/rag/retriever.js';
import { criarAppDeTeste, ids } from './helpers/app.js';
import { montarGeradorFalso } from './helpers/fake-chat.js';

// Validade conferida em cada mensagem, na base que está em memória: aqui não há banco nem leitura nenhuma.
// A base que veio do banco ou da cópia está em knowledge-sync.test.ts.

const LAST_DAY = '2026-12-28';
const NEXT_DAY = '2026-12-29';
/** 23:59 do dia 28 em Brasília: em UTC já é dia 29 */
const BEFORE_MIDNIGHT = new Date('2026-12-29T02:59:00Z');
/** 00:00 do dia 29 em Brasília */
const MIDNIGHT = new Date('2026-12-29T03:00:00Z');

const VALUE_ITEM = 'va-valor';
const VALUE_QUESTION = 'qual o valor do vale?';
/** Continuação sem nenhuma palavra da base */
const FOLLOW_UP = 'como falei, nesse caso?';
const answerOf = (id: string) => knowledgeItems.find((item) => item.id === id)!.respostaAprovada;
const bruno = findEmployee('bruno') as Employee;

/** Não acha nada: a continuação só tem os itens da última resposta */
class EmptyRetriever extends TfidfRetriever {
  override async search(): Promise<SearchResult[]> {
    return [];
  }
}

const teste = criarAppDeTeste();
let original: KnowledgeBase;

/** Põe em uso a base dos arquivos, com os itens dados valendo até o dia 28 */
function expireAfterLastDay(expiringIds: string[], retriever: Retriever = original.retriever) {
  setKnowledgeBase(assembleKnowledgeBase(original, retriever, new Map(expiringIds.map((id) => [id, LAST_DAY]))));
}

beforeEach(() => {
  original = currentKnowledgeBase();
  vi.useFakeTimers({ toFake: ['Date'], now: BEFORE_MIDNIGHT });
});

afterEach(() => {
  vi.useRealTimers();
  setKnowledgeBase(original);
  setGenerator();
});

describe('base no dia', () => {
  it('o item vale até o fim do último dia em Brasília e sai na virada, sem troca da base', () => {
    expireAfterLastDay([VALUE_ITEM]);
    expect(currentKnowledgeBase().items).toHaveLength(knowledgeItems.length);

    vi.setSystemTime(MIDNIGHT);
    expect(currentKnowledgeBase().items.map(({ id }) => id)).toEqual(
      knowledgeItems.map(({ id }) => id).filter((id) => id !== VALUE_ITEM),
    );
    expect(Object.isFrozen(currentKnowledgeBase().items)).toBe(true);
  });

  it('sem nenhum item vencido, é a mesma base, com a mesma busca', () => {
    expect(knowledgeOn(original, '2999-12-31')).toBe(original);
    const withValidity = assembleKnowledgeBase(original, original.retriever, new Map([[VALUE_ITEM, LAST_DAY]]));
    expect(knowledgeOn(withValidity, LAST_DAY)).toBe(withValidity);
    expect(knowledgeOn(withValidity, NEXT_DAY)).not.toBe(withValidity);
  });
});

describe('busca sem os vencidos', () => {
  const excluded = new Set([VALUE_ITEM]);
  const summaryOf = (results: SearchResult[]) => results.map(({ item, score, relevant }) => ({ id: item.id, score, relevant }));

  it.each([VALUE_QUESTION, 'perdi meu cartão do vale', 'qual a operadora do plano de saúde?'])(
    'palavras, "%s": os outros ficam com a mesma pontuação e a mesma ordem',
    async (question) => {
      const before = await original.retriever.search(question, bruno, 100);
      const after = await new ExcludingRetriever(original.retriever, excluded).search(question, bruno, 100);
      expect(summaryOf(after)).toEqual(summaryOf(before.filter(({ item }) => item.id !== VALUE_ITEM)));
    },
  );

  it('híbrido: a fusão e as marcações dos outros não mudam', async () => {
    const itemOf = (id: string) => knowledgeItems.find((item) => item.id === id) as KnowledgeItem;
    const fixed = (name: Retriever['name'], ranking: [string, number][]): Retriever => ({
      name,
      thresholds: name === 'tfidf' ? { approved: 0.55, generated: 0.25 } : { approved: 0.95, generated: 0.89 },
      search: async () => ranking.map(([id, score]) => ({ item: itemOf(id), score })),
    });
    const hybrid = new HybridRetriever(
      fixed('tfidf', [['va-operadora', 0.8], [VALUE_ITEM, 0.6], ['va-ferias', 0.3]]),
      fixed('embeddings', [['va-operadora', 0.96], ['va-ferias', 0.92], [VALUE_ITEM, 0.9]]),
    );
    const before = await hybrid.search('x', bruno, 100);
    const after = await new ExcludingRetriever(hybrid, excluded).search('x', bruno, 100);
    expect(after).toEqual(before.filter(({ item }) => item.id !== VALUE_ITEM));
    expect(after[0]).toMatchObject({ item: { id: 'va-operadora' }, approved: true });
  });

  it('se o vencido era o 1º, o seguinte não vira resposta pronta; a quantidade pedida é respeitada', async () => {
    const [first] = await original.retriever.search(VALUE_QUESTION, bruno, 1);
    const results = await new ExcludingRetriever(original.retriever, new Set([first.item.id])).search(VALUE_QUESTION, bruno, 2);
    expect(results).toHaveLength(2);
    expect(results.every(({ approved }) => approved === false)).toBe(true);
  });
});

describe('conversa e rotas na virada do dia', () => {
  it('resposta aprovada: sai no último dia e não sai no seguinte', async () => {
    expireAfterLastDay([VALUE_ITEM]);
    const sessaoId = await teste.identificar('bruno');
    const before = await teste.enviar('bruno', VALUE_QUESTION, sessaoId);
    expect(before.camada).toBe(6);
    expect(ids(before)).toEqual([VALUE_ITEM]);

    vi.setSystemTime(MIDNIGHT);
    const after = await teste.enviar('bruno', VALUE_QUESTION, sessaoId);
    expect(after.camada).not.toBe(6);
    expect(ids(after)).not.toContain(VALUE_ITEM);
    expect(after.respostas[0]).not.toContain(answerOf(VALUE_ITEM));
  });

  it.each([
    ['Comecei antes da compra, vou receber o vale cheio?', messages.earlyAdmission],
    ['Comecei depois da compra, vou receber o vale cheio?', answerOf('va-admissao-valor')],
  ])('regra da admissão, "%s": sem o item no prazo, o texto não sai', async (question, reply) => {
    expireAfterLastDay(['va-admissao-valor']);
    expect((await teste.perguntar('bruno', question)).respostas).toEqual([reply]);

    vi.setSystemTime(MIDNIGHT);
    const after = await teste.perguntar('bruno', question);
    expect(ids(after)).not.toContain('va-admissao-valor');
    expect(after.respostas[0]).not.toContain(reply);
  });

  it('lista de benefícios: o tema só com itens vencidos sai', async () => {
    const mealItems = knowledgeItems.map(({ id }) => id).filter((id) => id.startsWith('va-'));
    expireAfterLastDay(mealItems);
    const isMealItem = (id: string) => id.startsWith('va-');
    expect(ids(await teste.perguntar('bruno', 'quais benefícios eu tenho?')).some(isMealItem)).toBe(true);

    vi.setSystemTime(MIDNIGHT);
    expect(ids(await teste.perguntar('bruno', 'quais benefícios eu tenho?')).some(isMealItem)).toBe(false);
  });

  it('continuação: a última resposta vale no último dia e não é usada depois dele', async () => {
    expireAfterLastDay([VALUE_ITEM]);
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', VALUE_QUESTION, sessaoId);
    expireAfterLastDay([VALUE_ITEM], new EmptyRetriever(original.items));
    expect(ids(await teste.enviar('bruno', FOLLOW_UP, sessaoId))).toEqual([VALUE_ITEM]);

    vi.setSystemTime(MIDNIGHT);
    const after = await teste.enviar('bruno', FOLLOW_UP, sessaoId);
    expect(after.camada).toBe(8);
    expect(ids(after)).toEqual([]);
    expect(after.respostas[0]).not.toContain(answerOf(VALUE_ITEM));
  });

  it('a virada no meio de uma mensagem só vale para a próxima', async () => {
    class MidnightRetriever extends TfidfRetriever {
      override search(...args: Parameters<TfidfRetriever['search']>) {
        vi.setSystemTime(MIDNIGHT);
        return super.search(...args);
      }
    }
    const sessaoId = await teste.identificar('bruno');
    expireAfterLastDay([VALUE_ITEM], new MidnightRetriever(original.items));
    expect(ids(await teste.enviar('bruno', VALUE_QUESTION, sessaoId))).toEqual([VALUE_ITEM]);
    expect(ids(await teste.enviar('bruno', VALUE_QUESTION, sessaoId))).not.toContain(VALUE_ITEM);
  });

  it('/api/base, com e sem perfil, e /api/health contam só os itens no prazo', async () => {
    expireAfterLastDay([VALUE_ITEM]);
    const get = async (url: string) => (await teste.requisitar({ method: 'GET', url })).json();
    const idsIn = async (url: string) => ((await get(url)).itens as KnowledgeItem[]).map(({ id }) => id);
    for (const url of ['/api/base', '/api/base?perfilId=bruno']) expect(await idsIn(url)).toContain(VALUE_ITEM);

    vi.setSystemTime(MIDNIGHT);
    for (const url of ['/api/base', '/api/base?perfilId=bruno']) expect(await idsIn(url)).not.toContain(VALUE_ITEM);
    expect((await get('/api/health')).knowledgeBase.items).toBe(knowledgeItems.length - 1);
  });

  it('com todos os itens vencidos, a API continua no ar e responde que não sabe', async () => {
    expireAfterLastDay(knowledgeItems.map(({ id }) => id));
    vi.setSystemTime(MIDNIGHT);
    expect((await teste.perguntar('bruno', VALUE_QUESTION)).camada).toBe(8);
    const base = (await teste.requisitar({ method: 'GET', url: '/api/base' })).json();
    expect(base.itens).toEqual([]);
    expect(base.temas).toHaveLength(topics.length);
  });
});

describe('histórico enviado ao Claude', () => {
  it('a resposta que usou um item vencido não vai para o Claude; a pergunta vai', async () => {
    const { gerador, texto } = montarGeradorFalso();
    setGenerator(gerador);
    expireAfterLastDay([VALUE_ITEM]);
    const sessaoId = await teste.identificar('bruno');
    expect((await teste.enviar('bruno', VALUE_QUESTION, sessaoId)).camada).toBe(6);

    expireAfterLastDay([VALUE_ITEM], new EmptyRetriever(original.items));
    vi.setSystemTime(MIDNIGHT);
    await teste.enviar('bruno', FOLLOW_UP, sessaoId);
    expect(texto).toHaveBeenCalledTimes(1);
    const prompt = String(texto.mock.calls[0][0].at(-1)?.content);
    expect(prompt).toContain(VALUE_QUESTION);
    expect(prompt).toContain(EXPIRED_REPLY);
    expect(prompt).not.toContain(answerOf(VALUE_ITEM));
  });

  it('o resumo vale até o menor prazo das respostas resumidas', async () => {
    const memory = new ConversationMemory();
    const summarize = vi.fn<(turns: { replies: string[] }[], previous?: string) => Promise<{ text: string; costUsd: number }>>(
      async () => ({ text: 'Resumo.', costUsd: 0 }),
    );
    const add = (reply: string, today: string, validUntil?: string) =>
      memory.add({ question: 'pergunta', replies: [reply], ...(validUntil && { validUntil }) }, summarize, today);

    await add('com prazo', LAST_DAY, LAST_DAY);
    await add('também com prazo', LAST_DAY, LAST_DAY);
    for (let i = 2; i <= TURN_WINDOW; i++) await add('sem prazo', LAST_DAY);
    expect(summarize).toHaveBeenCalledTimes(1);
    expect(memory.asOf(LAST_DAY).summary).toBe('Resumo.');
    expect(memory.asOf(NEXT_DAY).summary).toBeUndefined();

    // No dia seguinte, nem o resumo vencido nem a resposta vencida entram no resumo novo, que fica sem prazo
    await add('sem prazo', NEXT_DAY);
    const [turns, previous] = summarize.mock.calls[1];
    expect(turns.map(({ replies }) => replies)).toEqual([[EXPIRED_REPLY]]);
    expect(previous).toBeUndefined();
    expect(memory.asOf('2999-12-31').summary).toBe('Resumo.');
  });
});
