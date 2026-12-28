import type { VersionContent } from '../knowledge/version-content.js';

// Base de conhecimento no banco: a parte dos comandos (carga e conferência) e a parte que a API lê com
// KNOWLEDGE_SOURCE=database.

export type KnowledgeSource = 'base_json' | 'manual';

/** Conteúdo do banco fora do formato. A mensagem pode ir para o log: só cita o item e o problema */
export class KnowledgeFormatError extends Error {
  override name = 'KnowledgeFormatError';
}

export interface ApprovedVersion {
  id: string;
  version: number;
  source: KnowledgeSource;
  contentHash: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  content: VersionContent;
}

/** Item com o que a carga e a conferência precisam saber dele */
export interface StoredKnowledgeItem {
  id: string;
  /** Ordem do item na base, a partir de 0 */
  position: number;
  /** Versão mais recente, em qualquer situação; ausente se o item não tem nenhuma */
  latest?: { version: number; source: KnowledgeSource };
  approved?: ApprovedVersion;
}

/** Versão que a carga grava, já aprovada */
export interface NewVersion {
  itemId: string;
  version: number;
  content: VersionContent;
  /** Versão aprovada que passa a inativa; ausente no item novo */
  replacedVersionId?: string;
}

export interface ItemPosition {
  id: string;
  position: number;
}

export interface LoadChanges {
  /** Itens novos e os que mudaram de lugar */
  positions: ItemPosition[];
  newVersions: NewVersion[];
}

export class LoadInProgressError extends Error {}

export interface KnowledgeRepository {
  /** Todos os itens, na ordem da base */
  findItems(): Promise<StoredKnowledgeItem[]>;
  /**
   * Lê os itens, chama decide para saber o que gravar e grava, numa transação só: com qualquer falha, nada fica.
   * Uma carga por vez: com outra em andamento, falha com LoadInProgressError, sem esperar.
   */
  saveVersions(approvedBy: string, decide: (stored: StoredKnowledgeItem[]) => LoadChanges): Promise<void>;
}

/** Versão aprovada, sem o conteúdo: basta para saber se algo mudou, porque versão aprovada não é editada */
export interface PublishedVersion {
  id: string;
  versionId: string;
  /** Último dia em que vale (AAAA-MM-DD); null: sem prazo */
  validUntil: string | null;
}

export interface PublishedItem extends PublishedVersion {
  contentHash: string;
  content: VersionContent;
}

/** Vetor de uma frase da versão: position 0 é a pergunta principal, e as seguintes são as variações */
export interface StoredEmbedding {
  versionId: string;
  position: number;
  vector: number[];
}

/** O que a API usa da base no banco. Só os vetores são gravados por aqui, nunca o conteúdo */
export interface PublishedKnowledgeRepository {
  /** Versões aprovadas, inclusive as vencidas, na ordem da base */
  findPublishedVersions(): Promise<PublishedVersion[]>;
  /** As mesmas, com o conteúdo */
  findPublishedItems(): Promise<PublishedItem[]>;
  /** Modelos com este nome e esta frase fixa, do mais novo para o mais antigo */
  findEmbeddingModels(name: string, probeText: string): Promise<{ id: string; vector: number[] }[]>;
  /** Devolve o id do modelo gravado */
  saveEmbeddingModel(name: string, probeText: string, vector: number[]): Promise<string>;
  /** Vetores deste modelo para as versões aprovadas */
  findEmbeddings(modelId: string): Promise<StoredEmbedding[]>;
  /** Não troca um vetor já gravado */
  saveEmbeddings(modelId: string, embeddings: StoredEmbedding[]): Promise<void>;
}
