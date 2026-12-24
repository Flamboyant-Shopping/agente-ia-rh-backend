import type { Audience, Employee, KnowledgeItem } from './types.js';

// Campo ausente no público = aceita qualquer valor
function accepts<T>(allowed: T[] | undefined, value: T): boolean {
  return allowed === undefined || allowed.includes(value);
}

function audienceMatches(audience: Audience, employee: Employee): boolean {
  if (!employee.cadastrado) return false;
  return (
    accepts(audience.contratos, employee.contrato) &&
    accepts(audience.niveis, employee.nivel) &&
    accepts(audience.areas, employee.area) &&
    accepts(audience.unidades, employee.unidade)
  );
}

/** Itens da base que o perfil pode receber. Número não cadastrado não recebe nenhum. */
export function itemsForEmployee(employee: Employee, items: readonly KnowledgeItem[]): KnowledgeItem[] {
  return items.filter((item) => audienceMatches(item.publico, employee));
}
