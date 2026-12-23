import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import { itemsForEmployee } from '../src/domain/audience-filter.js';

function idsDo(perfilId: string): string[] {
  const perfil = findEmployee(perfilId);
  if (!perfil) throw new Error(`perfil ${perfilId} ausente`);
  return itemsForEmployee(perfil, knowledgeItems).map((item) => item.id);
}

describe('itemsForEmployee', () => {
  it('Bruno (analista CLT) recebe CEN1 e não recebe NQC3 nem ESGO', () => {
    const ids = idsDo('bruno');
    expect(ids).toContain('ps-cen1');
    expect(ids).not.toContain('ps-nqc3');
    expect(ids).not.toContain('ps-esgo');
  });

  it('Carla (coordenadora PJ) recebe NQC3 e não recebe CEN1', () => {
    const ids = idsDo('carla');
    expect(ids).toContain('ps-nqc3');
    expect(ids).not.toContain('ps-cen1');
  });

  it('Ana (assistente CLT) recebe ESGO', () => {
    expect(idsDo('ana')).toContain('ps-esgo');
  });

  it('Diego (estagiário) recebe o item "não têm plano" e nenhum plano', () => {
    const ids = idsDo('diego');
    expect(ids).toContain('ps-sem-plano');
    expect(ids).not.toContain('ps-esgo');
    expect(ids).not.toContain('ps-cen1');
    expect(ids).not.toContain('ps-nqc3');
  });

  it('número não cadastrado não recebe nenhum item', () => {
    expect(idsDo('nao-cadastrado')).toEqual([]);
  });
});
