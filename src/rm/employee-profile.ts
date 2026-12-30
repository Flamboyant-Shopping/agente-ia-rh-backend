import type { ContractType, Level } from '../domain/types.js';

// Contrato e nível da pessoa a partir dos códigos do RM. O que não está nas listas fica não definido (null): nunca supor,
// porque é deles que sai a regra que vale para a pessoa (domain/audience-filter.ts).

/** CODTIPO: normal e rural, estagiário e prestador */
const CONTRACT_TYPES: Record<string, ContractType> = { N: 'CLT', R: 'CLT', T: 'estagio', O: 'PJ' };

/** Primeira palavra do cargo, sem acento e sem o ponto da abreviação */
const LEVELS: Record<string, Level> = {
  AUXILIAR: 'auxiliar',
  AUX: 'auxiliar',
  AJUDANTE: 'auxiliar',
  ASSISTENTE: 'assistente',
  ASSIST: 'assistente',
  ANALISTA: 'analista',
  COORDENADOR: 'coordenador',
  COORDENADORA: 'coordenador',
  'COORDENADOR(A)': 'coordenador',
  COORD: 'coordenador',
  ENCARREGADO: 'encarregado',
  ENCARREGADA: 'encarregado',
  ENCAR: 'encarregado',
  LIDER: 'lider',
  GERENTE: 'gerente',
};

export function toContractType(code: string | null): ContractType | null {
  return CONTRACT_TYPES[(code ?? '').trim().toUpperCase()] ?? null;
}

/** Estagiário é sempre desse nível, com qualquer cargo */
export function toLevel(jobTitle: string | null, contractType: ContractType | null): Level | null {
  if (contractType === 'estagio') return 'estagiario';
  const [firstWord = ''] = (jobTitle ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase().split(/\s+/);
  return LEVELS[firstWord.replace(/\.$/, '')] ?? null;
}

/** "ANA SOUZA" vira "Ana", como o agente chama a pessoa */
export function toFirstName(name: string): string {
  const [first = ''] = name.trim().split(/\s+/);
  return first.charAt(0).toLocaleUpperCase('pt-BR') + first.slice(1).toLocaleLowerCase('pt-BR');
}
