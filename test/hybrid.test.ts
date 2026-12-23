import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import type { Employee, KnowledgeItem } from '../src/domain/types.js';
import { env } from '../src/env.js';
import { withinMargin } from '../src/pipeline/search.js';
import { removeLeadingGreeting } from '../src/pipeline/conversation.js';
import { HybridRetriever, RRF_K, type Retriever, type SearchResult } from '../src/rag/retriever.js';

// Buscador híbrido com buscadores falsos (rankings fixos), sem modelo de embeddings

const bruno = findEmployee('bruno') as Employee;
const item = (id: string) => knowledgeItems.find((i) => i.id === id) as KnowledgeItem;

/** Buscador que devolve um ranking fixo e registra o perfil recebido */
function falso(
  nome: Retriever['name'],
  ranking: [string, number][],
  limiares = nome === 'tfidf' ? { approved: 0.55, generated: 0.25 } : { approved: 0.95, generated: 0.89 },
) {
  const perfis: Employee[] = [];
  const buscador: Retriever = {
    name: nome,
    thresholds: limiares,
    async search(_pergunta, perfil, k): Promise<SearchResult[]> {
      perfis.push(perfil);
      return ranking.slice(0, k).map(([id, score]) => ({ item: item(id), score }));
    },
  };
  return { buscador, perfis };
}

describe('HybridRetriever', () => {
  it('combina os rankings por Reciprocal Rank Fusion (k=60), com score normalizado', async () => {
    const tfidf = falso('tfidf', [['va-valor', 0.6], ['va-operadora', 0.4], ['va-ferias', 0.1]]);
    const emb = falso('embeddings', [['va-operadora', 0.92], ['va-valor', 0.91], ['va-ferias', 0.85]]);
    const resultados = await new HybridRetriever(tfidf.buscador, emb.buscador).search('x', bruno, 10);

    // va-valor e va-operadora empatam (1º num, 2º no outro); va-ferias é 3º nos dois
    const esperado = (1 / (RRF_K + 1) + 1 / (RRF_K + 2)) / (2 / (RRF_K + 1));
    expect(resultados.map((r) => r.item.id).sort()).toEqual(['va-ferias', 'va-operadora', 'va-valor']);
    expect(resultados[0].score).toBeCloseTo(esperado, 10);
    expect(resultados.at(-1)?.item.id).toBe('va-ferias');
    // Os dois buscadores recebem o perfil: o filtro vem antes da busca, em cada um
    expect(tfidf.perfis).toEqual([bruno]);
    expect(emb.perfis).toEqual([bruno]);
  });

  it('camada 6 só quando o TF-IDF passa do limiar e o 1º dele é também o 1º dos embeddings', async () => {
    const tfidf = falso('tfidf', [['va-valor', 0.8], ['va-operadora', 0.3]]);
    const concordam = falso('embeddings', [['va-valor', 0.95], ['va-ferias', 0.9], ['va-operadora', 0.9]]);
    // Antes bastava estar entre os 3 primeiros; com o item em 2º lugar, não há resposta pronta
    const discordam = falso('embeddings', [['va-operadora', 0.95], ['va-valor', 0.9], ['va-ferias', 0.9]]);

    const sim = await new HybridRetriever(tfidf.buscador, concordam.buscador).search('x', bruno, 5);
    expect(sim[0]).toMatchObject({ item: { id: 'va-valor' }, approved: true });
    expect(sim.slice(1).every((r) => r.approved === false)).toBe(true);

    const nao = await new HybridRetriever(tfidf.buscador, discordam.buscador).search('x', bruno, 5);
    expect(nao.every((r) => r.approved === false)).toBe(true);

    const tfidfBaixo = falso('tfidf', [['va-valor', 0.5]]);
    const baixo = await new HybridRetriever(tfidfBaixo.buscador, concordam.buscador).search('x', bruno, 5);
    expect(baixo.every((r) => r.approved === false)).toBe(true);
  });

  it('camada 7 recebe os 3 primeiros e os seguintes a até MARGEM_TRECHOS do 1º', async () => {
    // Mesma ordem nos dois: score = 61 / (61 + posição) → 1; 0,984; 0,968; 0,953 (dentro de 0,05); 0,938 (fora)
    const ids = ['va-valor', 'va-operadora', 'va-ferias', 'va-modalidade', 'va-segunda-via'];
    const tfidf = falso('tfidf', ids.map((id, i): [string, number] => [id, 0.4 - i * 0.05]));
    const emb = falso('embeddings', ids.map((id, i): [string, number] => [id, 0.95 - i * 0.01]));
    const resultados = await new HybridRetriever(tfidf.buscador, emb.buscador).search('x', bruno, 10);
    expect(resultados.map((r) => r.relevant)).toEqual([true, true, true, true, false]);
  });

  it('withinMargin: mínimo de 3, margem a partir do 1º e máximo de MAX_TRECHOS', () => {
    expect(withinMargin(2, 0.1, 1)).toBe(true);
    expect(withinMargin(3, 0.942, 0.992)).toBe(true);
    expect(withinMargin(3, 0.932, 0.992)).toBe(false);
    expect(withinMargin(env.MAX_TRECHOS, 1, 1)).toBe(false);
  });

  it.each([
    ['os dois abaixo: camada 8 sem Claude', 0.2, 0.88, false],
    ['só o TF-IDF acima', 0.3, 0.88, true],
    ['só os embeddings acima', 0.2, 0.9, true],
  ])('%s', async (_caso, scoreTfidf, scoreEmb, relevante) => {
    const tfidf = falso('tfidf', [['va-valor', scoreTfidf]]);
    const emb = falso('embeddings', [['va-valor', scoreEmb]]);
    const [primeiro] = await new HybridRetriever(tfidf.buscador, emb.buscador).search('x', bruno, 3);
    expect(primeiro.relevant).toBe(relevante);
  });

  it('perfil sem itens não devolve nada', async () => {
    const vazio = falso('tfidf', []);
    expect(await new HybridRetriever(vazio.buscador, falso('embeddings', []).buscador).search('x', bruno, 3)).toEqual([]);
  });
});

describe('removeLeadingGreeting', () => {
  it.each([
    ['Oi, Bruno! No mês da admissão o valor é proporcional.', 'No mês da admissão o valor é proporcional.'],
    ['Olá Bruno, o valor é R$ 1.222,00.', 'O valor é R$ 1.222,00.'],
    ['Oi! o cartão fica no DP.', 'O cartão fica no DP.'],
    ['Bom dia, Bruno. A segunda via é pelo app.', 'A segunda via é pelo app.'],
    ['Bruno, no mês da admissão o valor é proporcional.', 'Bruno, no mês da admissão o valor é proporcional.'],
    ['Oito dias depois o cartão fica pronto.', 'Oito dias depois o cartão fica pronto.'],
    ['Olá', 'Olá'],
  ])('"%s" → "%s"', (entrada, saida) => {
    expect(removeLeadingGreeting(entrada, 'Bruno')).toBe(saida);
  });
});
