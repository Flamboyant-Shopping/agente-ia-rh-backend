import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import { itemsForEmployee, uncertainItems } from '../src/domain/audience-filter.js';
import type { ContractType, Level, RegisteredEmployee } from '../src/domain/types.js';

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

// O RM pode não dizer o contrato ou o nível: o item que depende deles nunca vale, e fica marcado como incerto
describe('perfil incompleto', () => {
  const profile = (contrato?: ContractType, nivel?: Level): RegisteredEmployee => {
    const bruno = findEmployee('bruno');
    if (!bruno?.cadastrado) throw new Error('perfil bruno ausente');
    return { ...bruno, contrato, nivel };
  };
  const idsOf = (employee: RegisteredEmployee) => ({
    allowed: itemsForEmployee(employee, knowledgeItems).map(({ id }) => id),
    uncertain: uncertainItems(employee, knowledgeItems).map(({ id }) => id),
  });

  it('CLT sem nível: o vale vale, e o plano que depende do nível é incerto', () => {
    const { allowed, uncertain } = idsOf(profile('CLT'));
    expect(allowed).toContain('va-valor');
    expect(allowed).toContain('ps-operadora');
    for (const id of ['ps-esgo', 'ps-cen1', 'ps-nqc3', 'ps-sem-plano']) expect(allowed).not.toContain(id);
    expect([...uncertain].sort()).toEqual(['ps-cen1', 'ps-esgo']);
  });

  it('assistente sem contrato: nem o item só com nível vale', () => {
    const { allowed, uncertain } = idsOf(profile(undefined, 'assistente'));
    expect(allowed).toEqual(['ps-operadora']);
    for (const id of ['va-valor', 'ps-esgo', 'ps-sem-plano']) expect(uncertain).toContain(id);
    expect(uncertain).not.toContain('ps-cen1');
  });

  it('sem contrato e sem nível: só o item para todos vale, e os outros são incertos', () => {
    const { allowed, uncertain } = idsOf(profile());
    expect(allowed).toEqual(['ps-operadora']);
    expect(uncertain).toHaveLength(knowledgeItems.length - 1);
  });

  it('com o perfil completo ou sem cadastro, nada é incerto', () => {
    for (const id of ['ana', 'bruno', 'carla', 'diego', 'nao-cadastrado']) {
      expect(uncertainItems(findEmployee(id)!, knowledgeItems)).toEqual([]);
    }
  });
});
