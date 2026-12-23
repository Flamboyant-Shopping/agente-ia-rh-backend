import { describe, expect, it } from 'vitest';
import { knowledgeItems } from '../../src/data/loader.js';
import { criarAppDeTeste } from '../helpers/app.js';

// Casos cobertos:
// - 200 sem filtro, com todos os itens e os temas
// - ?perfilId filtra os planos: bruno só CEN1, carla só NQC3, ana só ESGO, diego só "sem plano"
// - perfil inexistente → 404 com { erro } em português
// - nenhum item tem o campo observacao (com e sem filtro)

const teste = criarAppDeTeste();

const PLANOS = ['ps-esgo', 'ps-cen1', 'ps-nqc3', 'ps-sem-plano'];

async function base(url: string) {
  const resposta = await teste.requisitar({ method: 'GET', url });
  return { status: resposta.statusCode, corpo: resposta.json() };
}

describe('GET /api/base', () => {
  it('responde 200 sem filtro com todos os itens e os temas', async () => {
    const { status, corpo } = await base('/api/base');
    expect(status).toBe(200);
    expect(corpo.itens).toHaveLength(knowledgeItems.length);
    expect(corpo.temas).toHaveLength(9);
  });

  it.each([
    ['bruno', 'ps-cen1'],
    ['carla', 'ps-nqc3'],
    ['ana', 'ps-esgo'],
    ['diego', 'ps-sem-plano'],
  ])('%s só recebe o plano %s', async (perfilId, plano) => {
    const { status, corpo } = await base(`/api/base?perfilId=${perfilId}`);
    expect(status).toBe(200);
    const planos = (corpo.itens as { id: string }[]).map((item) => item.id).filter((id) => PLANOS.includes(id));
    expect(planos).toEqual([plano]);
  });

  it('perfil inexistente devolve 404 em português', async () => {
    const { status, corpo } = await base('/api/base?perfilId=xyz');
    expect(status).toBe(404);
    expect(corpo).toEqual({ erro: 'Perfil "xyz" não encontrado.' });
  });

  it.each(['/api/base', '/api/base?perfilId=carla', '/api/base?perfilId=bruno'])(
    '%s não expõe o campo observacao',
    async (url) => {
      const { corpo } = await base(url);
      for (const item of corpo.itens as object[]) expect(item).not.toHaveProperty('observacao');
    },
  );
});
