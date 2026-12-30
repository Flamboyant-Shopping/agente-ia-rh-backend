// Tipos de domínio da base de conhecimento e dos perfis de demonstração

export const LEVELS = [
  'auxiliar',
  'assistente',
  'encarregado',
  'lider',
  'analista',
  'coordenador',
  'gerente',
  'estagiario',
] as const;
export type Level = (typeof LEVELS)[number];

export const CONTRACT_TYPES = ['CLT', 'PJ', 'estagio'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export interface RegisteredEmployee {
  id: string;
  nome: string;
  primeiroNome: string;
  telefone: string;
  cadastrado: true;
  cargo: string;
  /** Ausente quando o cargo do RM não diz o nível: nenhum item restrito por nível vale */
  nivel?: Level;
  /** Ausente quando o RM traz outro tipo, ou vínculos com contratos diferentes */
  contrato?: ContractType;
  area: string;
  unidade: string;
  /** Dados pedidos na identificação; nunca devem sair pela API */
  confirmacao: { nascimento: string; digitosCpf: string };
  ficticio: true;
  /** Identificado pelo RM: o nome não pode ir para o banco (security/own-name.ts) */
  isFromRm?: true;
}

/** Número que não pertence a nenhum colaborador: não tem perfil */
export interface UnregisteredEmployee {
  id: string;
  nome: string;
  telefone: string;
  cadastrado: false;
  ficticio: true;
  /** Identificação pelo RM ainda não confirmada: pode ser um colaborador, mas os dados dele não são conhecidos */
  isPending?: true;
}

export type Employee = RegisteredEmployee | UnregisteredEmployee;

export const isPendingEmployee = (employee: Employee): boolean => !employee.cadastrado && employee.isPending === true;

/** Quem pode receber um item. Campo ausente = todos. */
export interface Audience {
  contratos?: ContractType[];
  niveis?: Level[];
  areas?: string[];
  unidades?: string[];
}

export interface KnowledgeItem {
  id: string;
  area: 'DP';
  tema: string;
  perguntaPrincipal: string;
  variacoes: string[];
  respostaAprovada: string;
  publico: Audience;
  sensivel: boolean;
  responsavelRevisao: string;
  /** AAAA-MM-DD */
  revisadoEm: string;
  /** Anotação interna (pendência com o RH): nunca vai para o Claude, o chat ou a API */
  observacao?: string;
}

/** Item como sai na API, sem a anotação interna */
export type PublicKnowledgeItem = Omit<KnowledgeItem, 'observacao'>;

export interface Topic {
  ordem: number;
  nome: string;
  situacao: 'piloto' | 'a-preencher' | 'aguarda-definicoes';
  /** Palavras que identificam o tema numa pergunta (sem acento, minúsculas): travam a camada 6 e a exceção de dado pessoal */
  termos?: string[];
}
