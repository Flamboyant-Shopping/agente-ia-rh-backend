import type { VersionContent } from '../knowledge/version-content.js';

// Base de conhecimento no banco: a parte dos comandos (carga, conferência, rascunhos e aprovação) e a parte que a API lê
// com KNOWLEDGE_SOURCE=database.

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
  /** Alguma versão, em qualquer situação, não veio da carga: ela não mexe mais neste item */
  changedOutsideLoad: boolean;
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

export type KnowledgeVersionStatus = 'draft' | 'approved' | 'inactive';

/** Versão em qualquer situação, com o histórico dela. No rascunho e na inativa que nunca foi aprovada, approvedBy é null */
export interface StoredVersion extends ApprovedVersion {
  status: KnowledgeVersionStatus;
  /** Último dia em que vale (AAAA-MM-DD); null: sem prazo */
  validUntil: string | null;
  createdAt: Date;
  /** null nas versões da carga */
  writtenBy: string | null;
  /** Motivo de aprovar com um limite da busca descumprido */
  limitOverrideReason: string | null;
  inactivatedAt: Date | null;
  /** null na versão só substituída por outra */
  inactivatedBy: string | null;
  inactivationReason: string | null;
  /** Motivo de inativar com um limite da busca descumprido */
  inactivationOverrideReason: string | null;
  /** Motivo de inativar sem a prévia: ninguém sabe se um limite foi descumprido. Nunca junto com o anterior */
  previewSkipReason: string | null;
}

export interface VersionedItem {
  id: string;
  position: number;
  /** Da mais nova para a mais antiga */
  versions: StoredVersion[];
}

/** Uma gravação dos comandos de rascunho e aprovação */
export type VersionChange =
  | {
      action: 'save-draft';
      itemId: string;
      /** Só no item novo */
      position?: number;
      version: number;
      content: VersionContent;
      validUntil: string | null;
      /** Rascunho apagado, para este entrar no lugar */
      replacedDraftId?: string;
    }
  | {
      action: 'approve';
      itemId: string;
      draftId: string;
      /** Aprovada que passa a inativa; ausente se o item não tem nenhuma */
      replacedVersionId?: string;
      writtenBy: string;
      approvedBy: string;
      limitOverrideReason: string | null;
    }
  | {
      action: 'inactivate';
      itemId: string;
      versionId: string;
      inactivatedBy: string;
      reason: string;
      limitOverrideReason: string | null;
      previewSkipReason: string | null;
    }
  | {
      action: 'discard-draft';
      itemId: string;
      draftId: string;
      /** O rascunho é a única versão: o item, que nunca foi aprovado, sai junto */
      removesItem: boolean;
    };

/** Rascunhos, aprovação e histórico. Só os comandos usam: a API nunca vê um rascunho */
export interface KnowledgeVersionRepository {
  /** Todos os itens, na ordem da base, com todas as versões */
  findVersions(): Promise<VersionedItem[]>;
  /**
   * Lê tudo, chama decide para saber o que gravar e grava, numa transação só. Um erro em decide não grava nada.
   * Divide a trava com a carga: com outra gravação em andamento, falha com LoadInProgressError, sem esperar.
   */
  changeVersions(decide: (stored: VersionedItem[]) => VersionChange): Promise<void>;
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
