import type { VersionContent } from '../knowledge/version-content.js';

// Base de conhecimento no banco. Usada só pelos comandos knowledge:load e knowledge:check: a API lê o base.json.

export type KnowledgeSource = 'base_json' | 'manual';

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

export class LoadInProgressError extends Error {}

export interface KnowledgeRepository {
  /** Todos os itens, em ordem de id */
  findItems(): Promise<StoredKnowledgeItem[]>;
  /**
   * Lê os itens, chama decide para saber o que gravar e grava, numa transação só: com qualquer falha, nada fica.
   * Uma carga por vez: com outra em andamento, falha com LoadInProgressError, sem esperar.
   */
  saveVersions(approvedBy: string, decide: (stored: StoredKnowledgeItem[]) => NewVersion[]): Promise<void>;
}
