import type { Audience, Employee, KnowledgeItem, RegisteredEmployee } from './types.js';

// Campo ausente no público = aceita qualquer valor. Dado ausente no perfil só passa onde o público não restringe
function accepts<T>(allowed: T[] | undefined, value: T | undefined): boolean {
  return allowed === undefined || (value !== undefined && allowed.includes(value));
}

function audienceMatches(audience: Audience, employee: Employee): boolean {
  if (!employee.cadastrado) return false;
  return (
    accepts(audience.contratos, employee.contrato) &&
    accepts(audience.niveis, employee.nivel) &&
    // O nível sozinho não basta: há item só com níveis que não vale para todo contrato
    (audience.niveis === undefined || employee.contrato !== undefined) &&
    accepts(audience.areas, employee.area) &&
    accepts(audience.unidades, employee.unidade)
  );
}

/** Itens da base que o perfil pode receber. Número não cadastrado não recebe nenhum. */
export function itemsForEmployee(employee: Employee, items: readonly KnowledgeItem[]): KnowledgeItem[] {
  return items.filter((item) => audienceMatches(item.publico, employee));
}

/** O item valeria com algum valor para o que falta no perfil */
function couldMatch(audience: Audience, employee: RegisteredEmployee): boolean {
  return (
    (employee.contrato === undefined || accepts(audience.contratos, employee.contrato)) &&
    (employee.nivel === undefined || accepts(audience.niveis, employee.nivel)) &&
    accepts(audience.areas, employee.area) &&
    accepts(audience.unidades, employee.unidade)
  );
}

/** Itens que podem valer para a pessoa, sem dar para saber: só existem com contrato ou nível não definido */
export function uncertainItems(employee: Employee, items: readonly KnowledgeItem[]): KnowledgeItem[] {
  if (!employee.cadastrado || (employee.contrato !== undefined && employee.nivel !== undefined)) return [];
  return items.filter(({ publico }) => couldMatch(publico, employee) && !audienceMatches(publico, employee));
}
