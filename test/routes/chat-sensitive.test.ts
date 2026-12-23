import { describe, expect, it, vi } from 'vitest';
import { criarAppDeTeste, ids } from '../helpers/app.js';

// Casos cobertos (POST /api/chat com item sensível):
// - pergunta que casa com um item sensível faz transbordo direto na camada 6, sem o texto do item
// A base real não tem item sensível: o teste usa uma cópia em memória com va-segunda-via marcado (base.json não muda).

const { ITEM_SENSIVEL } = vi.hoisted(() => ({ ITEM_SENSIVEL: 'va-segunda-via' }));

vi.mock('../../src/data/loader.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/data/loader.js')>();
  return {
    ...original,
    knowledgeItems: original.knowledgeItems.map((item) =>
      item.id === ITEM_SENSIVEL ? { ...item, sensivel: true } : item,
    ),
  };
});

const { knowledgeItems } = await import('../../src/data/loader.js');
const sensivel = knowledgeItems.find((item) => item.id === ITEM_SENSIVEL)!;

const teste = criarAppDeTeste();

describe('POST /api/chat: item sensível', () => {
  it('faz transbordo direto, sem responder com o item', async () => {
    const saida = await teste.perguntar('bruno', sensivel.perguntaPrincipal);
    expect(sensivel.sensivel).toBe(true);
    expect(saida.camada).toBe(6);
    expect(saida.transbordo).toBe(true);
    expect(saida.estadoSessao).toBe('com-atendente');
    expect(ids(saida)).toEqual([ITEM_SENSIVEL]);
    expect(saida.respostas[0]).not.toContain(sensivel.respostaAprovada);
    expect(saida.respostas[0]).toContain('cuidado especial');
  });
});
