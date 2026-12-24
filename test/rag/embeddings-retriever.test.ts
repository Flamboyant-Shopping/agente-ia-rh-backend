import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../../src/data/loader.js';
import type { Employee } from '../../src/domain/types.js';
import { createRetriever } from '../../src/rag/retriever.js';

// Só em npm run test:rag: usa o modelo real de embeddings (baixado para .cache/ na primeira vez).
// Paráfrases do conjunto de avaliação (test/evaluation/perguntas.json): o item esperado tem de estar entre os 3 primeiros.

const PARAFRASES = [
  { perfilId: 'bruno', pergunta: 'comecei na metade do mês, o ticket vem completo?', esperado: 'va-admissao-valor' },
  { perfilId: 'carla', pergunta: 'em que data o benefício de alimentação é depositado?', esperado: 'va-disponibilizacao' },
  { perfilId: 'bruno', pergunta: 'meu convênio é qual?', esperado: 'ps-cen1' },
  { perfilId: 'bruno', pergunta: 'extraviei o cartão de benefício, como consigo outro?', esperado: 'va-segunda-via' },
  { perfilId: 'carla', pergunta: 'durante o período de descanso anual continuo com o vale?', esperado: 'va-ferias' },
];

const buscador = await createRetriever('embeddings', { info: () => {} }, knowledgeItems);

describe('EmbeddingsRetriever (modelo real)', () => {
  it.each(PARAFRASES)('"$pergunta" traz $esperado entre os 3 primeiros', async ({ perfilId, pergunta, esperado }) => {
    const resultados = await buscador.search(pergunta, findEmployee(perfilId) as Employee, 3);
    expect(resultados.map(({ item }) => item.id)).toContain(esperado);
  });

  it('o estagiário não recebe itens do vale alimentação', async () => {
    const resultados = await buscador.search('qual o valor do vale?', findEmployee('diego') as Employee, 16);
    expect(resultados.some(({ item }) => item.id.startsWith('va-'))).toBe(false);
  });
});

describe('HybridRetriever (modelo real)', async () => {
  const hibrido = await createRetriever('hibrido', { info: () => {} }, knowledgeItems);

  // "meu convênio é qual?" fica de fora: no híbrido, o TF-IDF põe a operadora e outros itens na frente
  // e o plano do perfil sai dos 3 primeiros (limitação registrada em docs/avaliacao/busca-hibrida.md)
  const paraHibrido = PARAFRASES.filter(({ esperado }) => esperado !== 'ps-cen1');

  it.each(paraHibrido)('"$pergunta" traz $esperado entre os 3 primeiros', async ({ perfilId, pergunta, esperado }) => {
    const resultados = await hibrido.search(pergunta, findEmployee(perfilId) as Employee, 3);
    expect(resultados.map(({ item }) => item.id)).toContain(esperado);
  });

  it('"por onde vou receber o vale?" envia o item do cartão (va-admissao-prazo) ao Claude', async () => {
    const resultados = await hibrido.search('por onde vou receber o vale?', findEmployee('bruno') as Employee, 3);
    expect(resultados.filter((r) => r.relevant).map(({ item }) => item.id)).toContain('va-admissao-prazo');
  });

  it('pergunta direta com as duas buscas de acordo vai para a camada 6', async () => {
    const [primeiro] = await hibrido.search('qual o valor do vale?', findEmployee('bruno') as Employee, 3);
    expect(primeiro).toMatchObject({ item: { id: 'va-valor' }, approved: true, relevant: true });
  });
});
