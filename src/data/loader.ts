import { z } from 'zod';
import employeesJson from './employees.json' with { type: 'json' };
import knowledgeBaseJson from './base.json' with { type: 'json' };
import topicsJson from './topics.json' with { type: 'json' };
import { CONTRACT_TYPES, LEVELS } from '../domain/types.js';
import type { Employee, KnowledgeItem, Topic } from '../domain/types.js';

// Esquemas que validam os JSON na carga: qualquer campo fora do formato derruba a API com mensagem clara
// (com o id do item e a posição no array, ex.: "item va-valor [12].revisadoEm")

const employeeSchema = z.discriminatedUnion('cadastrado', [
  z.object({
    id: z.string().min(1),
    nome: z.string().min(1),
    primeiroNome: z.string().min(1),
    telefone: z.string().min(1),
    cadastrado: z.literal(true),
    cargo: z.string().min(1),
    nivel: z.enum(LEVELS),
    contrato: z.enum(CONTRACT_TYPES),
    area: z.string().min(1),
    unidade: z.string().min(1),
    confirmacao: z.object({
      nascimento: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, 'use DD/MM/AAAA'),
      digitosCpf: z.string().regex(/^\d{3}$/, 'use 3 dígitos'),
    }),
    ficticio: z.literal(true),
  }),
  z.object({
    id: z.string().min(1),
    nome: z.string().min(1),
    telefone: z.string().min(1),
    cadastrado: z.literal(false),
    ficticio: z.literal(true),
  }),
]);

export const knowledgeItemSchema = z.object({
  id: z.string().min(1),
  area: z.literal('DP'),
  tema: z.string().min(1),
  perguntaPrincipal: z.string().min(1),
  variacoes: z.array(z.string().min(1)),
  respostaAprovada: z.string().min(1),
  publico: z.object({
    contratos: z.array(z.enum(CONTRACT_TYPES)).optional(),
    niveis: z.array(z.enum(LEVELS)).optional(),
    areas: z.array(z.string()).optional(),
    unidades: z.array(z.string()).optional(),
  }),
  sensivel: z.boolean(),
  responsavelRevisao: z.string().min(1),
  revisadoEm: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'),
  observacao: z.string().optional(),
});

const topicSchema = z.object({
  ordem: z.number().int().positive(),
  nome: z.string().min(1),
  situacao: z.enum(['piloto', 'a-preencher', 'aguarda-definicoes']),
  termos: z.array(z.string().min(1)).optional(),
});

/** "[12].revisadoEm" a partir do caminho do zod */
function formatPath(path: PropertyKey[]): string {
  return (
    path
      .map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`))
      .join('')
      .replace(/^\./, '') || '(raiz)'
  );
}

/** Id do elemento na posição, nos dados ainda não validados (sem id válido, undefined) */
function idAtPosition(data: unknown, position: PropertyKey | undefined): string | undefined {
  if (!Array.isArray(data) || typeof position !== 'number') return undefined;
  const element: unknown = data[position];
  if (typeof element !== 'object' || element === null || !('id' in element)) return undefined;
  return typeof element.id === 'string' && element.id ? element.id : undefined;
}

/** Valida um JSON da pasta data; o erro lista cada campo inválido com o id do elemento ("item"/"perfil") e a posição */
export function validateDataFile<T>(file: string, schema: z.ZodType<T>, data: unknown, label = 'item'): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const id = idAtPosition(data, issue.path[0]);
      return `- ${id ? `${label} ${id} ` : ''}${formatPath(issue.path)}: ${issue.message}`;
    });
    throw new Error(`Arquivo src/data/${file} fora do formato:\n${lines.join('\n')}`);
  }
  return result.data;
}

/** Todo item usa um tema de topics.json com ao menos um termo: a trava da camada 6 (mentionsTopic) depende deles */
export function checkTopics(items: readonly KnowledgeItem[], topics: readonly Topic[]) {
  const byName = new Map(topics.map((topic) => [topic.nome, topic]));
  const errors = items.flatMap(({ id, tema: topicName }, position) => {
    const found = byName.get(topicName);
    if (!found) return [`- item ${id} [${position}] usa o tema "${topicName}", que não existe em topics.json`];
    if (!found.termos?.length) {
      return [
        `- item ${id} [${position}] usa o tema "${topicName}", que não tem termos em topics.json (a trava da camada 6 depende deles)`,
      ];
    }
    return [];
  });
  if (errors.length > 0) throw new Error(`Arquivo src/data/base.json com tema inválido:\n${errors.join('\n')}`);
}

function assertUniqueIds(file: string, list: { id: string }[]) {
  const seen = new Set<string>();
  for (const { id } of list) {
    if (seen.has(id)) throw new Error(`Arquivo src/data/${file}: id repetido "${id}"`);
    seen.add(id);
  }
}

/** Itens e temas já conferidos, antes de virarem uma base em uso (src/knowledge/knowledge-base.ts) */
export interface KnowledgeContent {
  readonly items: readonly KnowledgeItem[];
  readonly topics: readonly Topic[];
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Confere os itens e os temas e devolve uma cópia que ninguém altera. Qualquer problema vira erro */
export function parseKnowledge(itemsData: unknown, topicsData: unknown): KnowledgeContent {
  // Base vazia deixaria o agente sem nenhuma resposta: também é inválida
  const items = validateDataFile('base.json', z.array(knowledgeItemSchema).min(1), itemsData);
  const topics = validateDataFile('topics.json', z.array(topicSchema), topicsData).sort((a, b) => a.ordem - b.ordem);
  assertUniqueIds('base.json', items);
  checkTopics(items, topics);
  return deepFreeze({ items, topics });
}

export const employees: Employee[] = validateDataFile('employees.json', z.array(employeeSchema), employeesJson, 'perfil');
assertUniqueIds('employees.json', employees);

// Conteúdo dos arquivos na subida. A esteira e as rotas usam a base em uso (currentKnowledgeBase), nunca estes dois
export const { items: knowledgeItems, topics } = parseKnowledge(knowledgeBaseJson, topicsJson);

export function findEmployee(id: string): Employee | undefined {
  return employees.find((employee) => employee.id === id);
}
