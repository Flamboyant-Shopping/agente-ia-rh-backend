import { errorLabel } from '../database/error-label.js';
import { KnowledgeFormatError, type PublishedItem, type PublishedKnowledgeRepository } from '../database/knowledge.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import {
  buildKnowledgeBase,
  currentKnowledgeBase,
  fileKnowledge,
  knowledgeLoadedAt,
  replaceKnowledgeBase,
  setKnowledgeBase,
} from './knowledge-base.js';
import type { KnowledgeCopy } from './knowledge-copy.js';
import { activeOn, fingerprintOf, toKnowledgeData } from './published-knowledge.js';
import { createStoredEmbedder } from './stored-embeddings.js';

// Base lida do banco (KNOWLEDGE_SOURCE=database). Não tem agendador próprio: a verificação do banco, a cada 30 segundos,
// chama sync(), que só relê e troca a base se algo mudou. Falha aqui nunca chega ao atendimento: a base em uso continua.

/** Base recusada só é tentada de novo depois disto, ou quando mudar: montar de novo gera vetores e repete o erro no log */
export const REJECTED_RETRY_MS = 10 * 60_000;

/** database: banco; copy: última cópia válida; file: base.json */
export type KnowledgeOrigin = 'database' | 'copy' | 'file';

/** Situação para o /api/health */
export interface KnowledgeStatus {
  source: KnowledgeOrigin;
  items: number;
  loadedAt: string;
  /** A última leitura do banco falhou, ou a base que está nele foi recusada. Sempre false com KNOWLEDGE_SOURCE=file */
  lastReadFailed: boolean;
}

interface KnowledgeLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface KnowledgeSyncOptions {
  /** undefined com o banco fora do ar */
  repository: () => PublishedKnowledgeRepository | undefined;
  copy: KnowledgeCopy;
  logger: KnowledgeLogger;
}

/** Erro de formato é texto nosso; os outros podem vir do banco, e só o tipo e o código vão para o log */
const reasonOf = (error: unknown) => (error instanceof KnowledgeFormatError ? error.message : errorLabel(error));

export class KnowledgeSync {
  private origin: KnowledgeOrigin = 'file';
  /** Versões da base em uso; ausente com a do base.json */
  private loadedFingerprint: string | undefined;
  private rejected: { fingerprint: string; retryAt: number } | undefined;
  private failed = false;
  private started = false;
  private stopped = false;
  private running: Promise<void> = Promise.resolve();
  private isRunning = false;

  constructor(private readonly options: KnowledgeSyncOptions) {}

  currentOrigin(): KnowledgeOrigin {
    return this.origin;
  }

  lastReadFailed(): boolean {
    return this.failed || !this.options.repository();
  }

  /** Na subida, antes de atender: banco, última cópia ou base.json, nessa ordem */
  async start() {
    await this.track(async () => {
      await this.read();
      if (this.loadedFingerprint === undefined && !(await this.useCopy())) await this.useFile();
      // Só agora as verificações podem trocar a base: antes, uma delas poderia ser desfeita pela cópia
      this.started = true;
    });
  }

  /** Confere se algo mudou no banco e, se mudou, troca a base. Uma por vez. Nunca rejeita */
  async sync() {
    if (!this.started || this.stopped || this.isRunning) return;
    await this.track(() => this.read());
  }

  /** Espera a leitura em andamento e não começa outra (encerramento) */
  async stop() {
    this.stopped = true;
    await this.running.catch(() => {});
  }

  private async track(work: () => Promise<void>) {
    this.isRunning = true;
    this.running = work().finally(() => {
      this.isRunning = false;
    });
    await this.running;
  }

  private async read() {
    const { logger } = this.options;
    const repository = this.options.repository();
    if (!repository) return;
    const today = dayInSaoPaulo(new Date());
    let items: PublishedItem[];
    let data: ReturnType<typeof toKnowledgeData>;
    try {
      const current = fingerprintOf(activeOn(await repository.findPublishedVersions(), today));
      if (current === this.loadedFingerprint) {
        this.markUpToDate();
        return;
      }
      if (this.rejected?.fingerprint === current && Date.now() < this.rejected.retryAt) return;
      items = activeOn(await repository.findPublishedItems(), today);
      data = toKnowledgeData(items);
    } catch (error) {
      if (!this.failed) {
        logger.error(`[knowledge] failed to read the knowledge base from the database: it will be retried. Reason: ${reasonOf(error)}`);
      }
      this.failed = true;
      return;
    }

    const fingerprint = fingerprintOf(items);
    // Vazia ou fora do formato: a troca recusa, registra o motivo e mantém a atual
    if (!(await replaceKnowledgeBase(data, logger, undefined, createStoredEmbedder(repository, items, logger)))) {
      this.rejected = { fingerprint, retryAt: Date.now() + REJECTED_RETRY_MS };
      this.failed = true;
      return;
    }
    this.loadedFingerprint = fingerprint;
    this.markUpToDate();
    try {
      await this.options.copy.save(items);
    } catch (error) {
      logger.error(`[knowledge] failed to save the local copy of the knowledge base. Reason: ${errorLabel(error)}`);
    }
  }

  /** A base em uso é a do banco, mesmo que tenha vindo da cópia */
  private markUpToDate() {
    if (this.origin !== 'database') this.options.logger.info('[knowledge] using the knowledge base from the database');
    else if (this.failed) this.options.logger.info('[knowledge] the database can be read again');
    this.origin = 'database';
    this.rejected = undefined;
    this.failed = false;
  }

  private async useCopy(): Promise<boolean> {
    const { copy, logger } = this.options;
    try {
      const items = activeOn(await copy.load(), dayInSaoPaulo(new Date()));
      if (!(await replaceKnowledgeBase(toKnowledgeData(items), logger))) return false;
      this.origin = 'copy';
      this.loadedFingerprint = fingerprintOf(items);
      logger.warn('[knowledge] no valid knowledge base in the database: using the last valid local copy');
      return true;
    } catch (error) {
      logger.warn(`[knowledge] the local copy of the knowledge base cannot be used. Reason: ${String(error)}`);
      return false;
    }
  }

  private async useFile() {
    this.options.logger.error('[knowledge] no valid knowledge base in the database and no valid local copy: using base.json');
    setKnowledgeBase(await buildKnowledgeBase(fileKnowledge, this.options.logger));
    this.origin = 'file';
  }
}

let active: KnowledgeSync | undefined;

/** Define a leitura do banco usada pela API; undefined com KNOWLEDGE_SOURCE=file */
export function setKnowledgeSync(sync: KnowledgeSync | undefined) {
  active = sync;
}

export function knowledgeStatus(): KnowledgeStatus {
  return {
    source: active?.currentOrigin() ?? 'file',
    items: currentKnowledgeBase().items.length,
    loadedAt: knowledgeLoadedAt().toISOString(),
    lastReadFailed: active?.lastReadFailed() ?? false,
  };
}
