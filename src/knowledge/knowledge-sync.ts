import { errorLabel } from '../database/error-label.js';
import { KnowledgeFormatError, type PublishedItem, type PublishedKnowledgeRepository } from '../database/knowledge.js';
import { dayInSaoPaulo } from '../pipeline/budget.js';
import {
  currentKnowledgeBase,
  isKnowledgeAvailable,
  knowledgeLoadedAt,
  replaceKnowledgeBase,
  setKnowledgeBase,
  setKnowledgeDeadline,
  unavailableKnowledge,
} from './knowledge-base.js';
import type { KnowledgeCopy } from './knowledge-copy.js';
import { activeOn, fingerprintOf, toKnowledgeData } from './published-knowledge.js';
import { createStoredEmbedder } from './stored-embeddings.js';

// Base lida do banco (KNOWLEDGE_SOURCE=database), a fonte oficial. A verificação do banco, a cada 30 segundos, chama sync(),
// que só relê e troca a base se algo mudou. Falha aqui nunca chega ao atendimento: a base em uso continua, até o limite de
// tempo sem confirmação do banco. O base.json nunca entra no lugar dela.

/** Base recusada só é tentada de novo depois disto, ou quando mudar: montar de novo gera vetores e repete o erro no log */
export const REJECTED_RETRY_MS = 10 * 60_000;
/** Intervalo para gravar a cópia de novo sem mudança na base, só para atualizar a data da última confirmação */
export const COPY_REFRESH_MS = 60 * 60_000;
/** Diferença aceita entre o relógio e a data da cópia. Mais no futuro que isto, a idade dela é desconhecida */
const CLOCK_TOLERANCE_MS = 5 * 60_000;
/** Intervalo para registrar no log que o tempo da base acabou. O atendimento confere o tempo em cada mensagem */
const AVAILABILITY_CHECK_MS = 60_000;

/** database: banco; copy: última cópia válida; file: base.json; none: nenhuma base confiável */
export type KnowledgeOrigin = 'database' | 'copy' | 'file' | 'none';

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
  /** Quanto tempo a base vale sem confirmação do banco, na memória e na cópia (KNOWLEDGE_COPY_MAX_AGE_HOURS) */
  maxAgeMs: number;
  logger: KnowledgeLogger;
}

/** Erro de formato é texto nosso; os outros podem vir do banco, e só o tipo e o código vão para o log */
const reasonOf = (error: unknown) => (error instanceof KnowledgeFormatError ? error.message : errorLabel(error));

export class KnowledgeSync {
  /** De onde veio a última base posta em uso. Se ela ainda vale, quem diz é currentOrigin */
  private origin: Exclude<KnowledgeOrigin, 'file'> = 'none';
  /** Base em uso, como veio do banco ou da cópia; ausente sem nenhuma */
  private loaded: { fingerprint: string; items: readonly PublishedItem[] } | undefined;
  private rejected: { fingerprint: string; retryAt: number } | undefined;
  private failed = false;
  /** Data da cópia gravada; ausente quando ela não é a da base em uso */
  private copySavedAt: number | undefined;
  private copyFailed = false;
  private unavailableReported = false;
  private started = false;
  private stopped = false;
  private running: Promise<void> = Promise.resolve();
  private isRunning = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: KnowledgeSyncOptions) {}

  currentOrigin(): KnowledgeOrigin {
    return isKnowledgeAvailable() ? this.origin : 'none';
  }

  lastReadFailed(): boolean {
    return this.failed || !this.options.repository();
  }

  /** Na subida, antes de atender: banco ou última cópia, nessa ordem. Sem nenhum dos dois, fica sem base */
  async start() {
    await this.track(async () => {
      setKnowledgeBase(unavailableKnowledge);
      await this.read();
      if (!this.loaded) await this.useCopy();
      this.reportAvailability();
      // Só agora as verificações podem trocar a base: antes, uma delas poderia ser desfeita pela cópia
      this.started = true;
    });
    // Com o banco fora do ar, ninguém chama sync(). O temporizador sozinho não mantém o processo vivo
    this.timer = setInterval(() => this.reportAvailability(), AVAILABILITY_CHECK_MS);
    this.timer.unref();
  }

  /** Confere se algo mudou no banco e, se mudou, troca a base. Uma por vez. Nunca rejeita */
  async sync() {
    if (!this.started || this.stopped || this.isRunning) return;
    await this.track(() => this.read());
  }

  /** Espera a leitura em andamento e não começa outra (encerramento) */
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running.catch(() => {});
  }

  /** Registra uma vez no log que não há base confiável */
  reportAvailability() {
    if (isKnowledgeAvailable() || this.unavailableReported) return;
    this.unavailableReported = true;
    this.options.logger.error(
      '[knowledge] no knowledge base: the database cannot be used and there is no copy within the allowed age. ' +
        'Questions about the knowledge base get the "no information" reply until the database can be read',
    );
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
      if (current === this.loaded?.fingerprint) {
        this.markUpToDate();
        await this.refreshCopy();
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
    this.loaded = { fingerprint, items };
    this.copySavedAt = undefined;
    this.markUpToDate();
    await this.refreshCopy();
  }

  /** O banco acabou de confirmar a base em uso, mesmo que ela tenha vindo da cópia: o tempo dela recomeça */
  private markUpToDate() {
    if (this.origin !== 'database' || this.unavailableReported) {
      this.options.logger.info('[knowledge] using the knowledge base from the database');
    } else if (this.failed) {
      this.options.logger.info('[knowledge] the database can be read again');
    }
    this.origin = 'database';
    this.rejected = undefined;
    this.failed = false;
    this.unavailableReported = false;
    setKnowledgeDeadline(Date.now() + this.options.maxAgeMs);
  }

  /** Grava a cópia quando a base muda e, sem mudança, de hora em hora. Com falha, tenta de novo na próxima verificação */
  private async refreshCopy() {
    if (!this.loaded) return;
    if (this.copySavedAt !== undefined && Date.now() - this.copySavedAt < COPY_REFRESH_MS) return;
    try {
      await this.options.copy.save(this.loaded.items);
      this.copySavedAt = Date.now();
      this.copyFailed = false;
    } catch (error) {
      if (!this.copyFailed) {
        this.options.logger.error(`[knowledge] failed to save the local copy of the knowledge base. Reason: ${errorLabel(error)}`);
      }
      this.copyFailed = true;
    }
  }

  private async useCopy() {
    const { copy, logger, maxAgeMs } = this.options;
    try {
      const { items: savedItems, savedAt } = await copy.load();
      const lastConfirmation = `the database last confirmed it at ${savedAt.toISOString()}`;
      if (savedAt.getTime() > Date.now() + CLOCK_TOLERANCE_MS) throw new Error(`${lastConfirmation}, which is in the future`);
      const deadline = savedAt.getTime() + maxAgeMs;
      if (Date.now() >= deadline) throw new Error(`${lastConfirmation}, beyond the allowed age`);

      const items = activeOn(savedItems, dayInSaoPaulo(new Date()));
      if (!(await replaceKnowledgeBase(toKnowledgeData(items), logger))) return;
      setKnowledgeDeadline(deadline);
      this.origin = 'copy';
      this.loaded = { fingerprint: fingerprintOf(items), items };
      this.copySavedAt = savedAt.getTime();
      logger.warn(
        `[knowledge] no valid knowledge base in the database: using the last valid local copy until ${new Date(deadline).toISOString()}`,
      );
    } catch (error) {
      logger.warn(`[knowledge] the local copy of the knowledge base cannot be used. Reason: ${String(error)}`);
    }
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
