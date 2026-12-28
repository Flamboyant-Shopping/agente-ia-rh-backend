import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CONTRACT_TYPES, LEVELS } from '../domain/types.js';
import type { Audience, KnowledgeItem } from '../domain/types.js';

// Conteúdo de uma versão da base no banco: o item do base.json com os nomes de campo do glossário. Os valores não mudam.

/** Público gravado em JSON. Campo ausente = todos; campo desconhecido é erro, para nunca liberar um item por engano */
export const storedAudienceSchema = z.strictObject({
  contractTypes: z.array(z.enum(CONTRACT_TYPES)).optional(),
  levels: z.array(z.enum(LEVELS)).optional(),
  departments: z.array(z.string()).optional(),
  units: z.array(z.string()).optional(),
});
export type StoredAudience = z.infer<typeof storedAudienceSchema>;

export interface VersionContent {
  area: string;
  topic: string;
  mainQuestion: string;
  variations: string[];
  approvedAnswer: string;
  audience: StoredAudience;
  sensitive: boolean;
  reviewOwner: string;
  /** AAAA-MM-DD */
  reviewedOn: string;
  internalNote: string | null;
}

/** Campo do base.json → campo gravado. Um campo novo no item não compila até entrar aqui */
const CONTENT_FIELDS = {
  area: 'area',
  tema: 'topic',
  perguntaPrincipal: 'mainQuestion',
  variacoes: 'variations',
  respostaAprovada: 'approvedAnswer',
  publico: 'audience',
  sensivel: 'sensitive',
  responsavelRevisao: 'reviewOwner',
  revisadoEm: 'reviewedOn',
  observacao: 'internalNote',
} as const satisfies Record<Exclude<keyof KnowledgeItem, 'id'>, keyof VersionContent>;

const AUDIENCE_FIELDS = {
  contratos: 'contractTypes',
  niveis: 'levels',
  areas: 'departments',
  unidades: 'units',
} as const satisfies Record<keyof Audience, keyof StoredAudience>;

function toStoredAudience(audience: Audience): StoredAudience {
  const entries = Object.entries(AUDIENCE_FIELDS).flatMap(([field, stored]) => {
    const values = audience[field as keyof Audience];
    return values === undefined ? [] : [[stored, [...values]]];
  });
  return storedAudienceSchema.parse(Object.fromEntries(entries));
}

export function toVersionContent(item: KnowledgeItem): VersionContent {
  return {
    area: item.area,
    topic: item.tema,
    mainQuestion: item.perguntaPrincipal,
    variations: [...item.variacoes],
    approvedAnswer: item.respostaAprovada,
    audience: toStoredAudience(item.publico),
    sensitive: item.sensivel,
    reviewOwner: item.responsavelRevisao,
    reviewedOn: item.revisadoEm,
    internalNote: item.observacao ?? null,
  };
}

/** O caminho de volta: item no formato do base.json, ainda por conferir (parseKnowledge) */
export function toItemData(id: string, content: VersionContent): Record<string, unknown> {
  // Campo desconhecido no público é erro, para nunca liberar um item por engano
  const audience = storedAudienceSchema.parse(content.audience);
  const publico = Object.fromEntries(
    Object.entries(AUDIENCE_FIELDS).flatMap(([field, stored]) => (audience[stored] ? [[field, audience[stored]]] : [])),
  );
  const fields = Object.entries(CONTENT_FIELDS).flatMap(([name, field]) =>
    content[field] === null ? [] : [[name, content[field]]],
  );
  return { id, ...Object.fromEntries(fields), publico };
}

/** JSON com as chaves em ordem: o JSONB do PostgreSQL não guarda a ordem em que elas foram gravadas */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) =>
    typeof field === 'object' && field !== null && !Array.isArray(field)
      ? Object.fromEntries(Object.entries(field).sort(([a], [b]) => (a < b ? -1 : 1)))
      : field,
  );
}

/** SHA-256 do conteúdo. Só estes campos entram, mesmo que o objeto tenha outros */
export function contentHash(content: VersionContent): string {
  const fields = Object.values(CONTENT_FIELDS).map((field) => [field, content[field]]);
  return createHash('sha256').update(canonicalJson(Object.fromEntries(fields))).digest('hex');
}

/** 48 bits bastam para diferenciar as versões de um item, e a marca é gravada em cada troca da memória */
const VERSION_MARK_LENGTH = 12;

/** Marca curta do conteúdo do item: muda com qualquer campo e é a mesma no banco, na cópia e no arquivo */
export const versionMark = (item: KnowledgeItem) => contentHash(toVersionContent(item)).slice(0, VERSION_MARK_LENGTH);

export interface FieldDifference {
  /** Nome no base.json */
  field: string;
  inFile: unknown;
  inDatabase: unknown;
}

/** Compara campo a campo, inclusive a ordem das variações e de cada lista do público */
export function compareContent(inFile: VersionContent, inDatabase: VersionContent): FieldDifference[] {
  return Object.entries(CONTENT_FIELDS)
    .filter(([, field]) => canonicalJson(inFile[field]) !== canonicalJson(inDatabase[field]))
    .map(([name, field]) => ({ field: name, inFile: inFile[field], inDatabase: inDatabase[field] }));
}
