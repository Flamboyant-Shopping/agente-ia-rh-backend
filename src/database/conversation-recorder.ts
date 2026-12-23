import {
  conversationStateSchema,
  type ConversationRepository,
  type StoredConversation,
  type StoredMessage,
} from './conversation.js';
import { errorLabel } from './error-label.js';
import { noRecords, type ConversationRecords } from './records.js';

// Grava as conversas em segundo plano. Uma gravação por vez em cada conversa; o que não foi gravado (banco fora do ar
// ou falha) fica em memória e vai na próxima mensagem ou na próxima verificação do banco com sucesso.

/** Espera máxima pela busca de uma conversa: depois disso, o atendimento segue com uma sessão nova */
export const LOOKUP_TIMEOUT_MS = 3_000;
/** Limites do que fica em memória com o banco fora do ar por muito tempo; os mais antigos saem */
const MAX_UNSAVED_CONVERSATIONS = 1_000;
const MAX_UNSAVED_MESSAGES = 200;
const MAX_CLOSED_IDS = 10_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** O que o gravador usa da conexão com o banco */
export interface ConversationDatabase {
  whenChecked(): Promise<void>;
  availableClient(): { conversations: ConversationRepository } | undefined;
}

/** Conversa com algo a gravar */
interface UnsavedConversation {
  id: string;
  latest?: StoredConversation;
  messages: StoredMessage[];
  records: ConversationRecords;
  closing: boolean;
  /** Já avisou desta sequência de falhas */
  failed: boolean;
  writing?: Promise<void>;
}

/** Os itens ainda não gravados */
function without<T>(items: T[], saved: T[]): T[] {
  const done = new Set(saved);
  return items.filter((item) => !done.has(item));
}

/** Junta os registros, com o mesmo limite das mensagens. Alerta de mensagem que saiu perde a ligação com ela */
function addRecords(current: ConversationRecords, added: ConversationRecords, droppedMessages: StoredMessage[]): ConversationRecords {
  const dropped = new Set(droppedMessages.map(({ id }) => id));
  return {
    gaps: [...current.gaps, ...added.gaps].slice(-MAX_UNSAVED_MESSAGES),
    alerts: [...current.alerts, ...added.alerts]
      .slice(-MAX_UNSAVED_MESSAGES)
      .map((alert) => (alert.messageId && dropped.has(alert.messageId) ? { ...alert, messageId: null } : alert)),
    llmUsage: [...current.llmUsage, ...added.llmUsage].slice(-MAX_UNSAVED_MESSAGES),
  };
}

export class ConversationRecorder {
  private readonly unsaved = new Map<string, UnsavedConversation>();
  /** Encerradas nesta execução: não voltam, mesmo que o encerramento ainda não tenha chegado ao banco */
  private readonly closedIds = new Set<string>();

  constructor(
    private readonly database: ConversationDatabase,
    private readonly logger: { warn(message: string): void },
    /** A conversa já passou do prazo de guarda e não pode ser retomada */
    private readonly isExpired: (lastMessageAt: Date) => boolean = () => false,
  ) {}

  /** Agenda a gravação da conversa, das mensagens e dos registros novos, sem esperar */
  save(conversation: StoredConversation, messages: StoredMessage[], records: ConversationRecords = noRecords()) {
    if (conversation.status === 'closed') this.markClosed(conversation.id);
    const entry = this.entryFor(conversation.id);
    entry.latest = conversation;
    const allMessages = [...entry.messages, ...messages];
    entry.messages = allMessages.slice(-MAX_UNSAVED_MESSAGES);
    entry.records = addRecords(entry.records, records, allMessages.slice(0, -MAX_UNSAVED_MESSAGES));
    this.write(entry);
  }

  /** Agenda o encerramento, sem esperar */
  close(conversationId: string) {
    if (!UUID.test(conversationId)) return;
    this.markClosed(conversationId);
    const entry = this.entryFor(conversationId);
    entry.closing = true;
    this.write(entry);
  }

  /** Conversa gravada que pode ser retomada. Banco fora do ar, falha ou demora: undefined */
  async find(conversationId: string, employeeId?: string): Promise<StoredConversation | undefined> {
    if (!UUID.test(conversationId) || this.closedIds.has(conversationId)) return undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new DOMException('lookup timeout', 'TimeoutError')), LOOKUP_TIMEOUT_MS);
      });
      const row = await Promise.race([this.lookUp(conversationId, employeeId), timeout]);
      // Pode ter sido encerrada durante a busca
      if (!row || this.closedIds.has(conversationId) || this.isExpired(row.lastMessageAt)) return undefined;
      return { ...row, state: conversationStateSchema.parse(row.state) };
    } catch (error) {
      this.warn('failed to load a conversation: starting a new one', error);
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Tenta gravar tudo o que ficou pendente (a cada verificação do banco com sucesso) */
  flush() {
    for (const entry of this.unsaved.values()) this.write(entry);
  }

  /** Última tentativa das pendentes e espera por elas (encerramento) */
  async waitForWrites() {
    this.flush();
    await Promise.all([...this.unsaved.values()].map(({ writing }) => writing));
  }

  warn(message: string, error: unknown) {
    this.logger.warn(`[conversations] ${message}. Reason: ${errorLabel(error)}`);
  }

  private async lookUp(conversationId: string, employeeId?: string) {
    // Logo depois da subida, a conexão pode estar em andamento
    await this.database.whenChecked();
    await this.unsaved.get(conversationId)?.writing;
    return this.database.availableClient()?.conversations.findOpen(conversationId, employeeId);
  }

  private entryFor(id: string): UnsavedConversation {
    let entry = this.unsaved.get(id);
    if (!entry) {
      if (this.unsaved.size >= MAX_UNSAVED_CONVERSATIONS) {
        const oldest = [...this.unsaved.values()].find(({ writing }) => !writing);
        if (oldest) this.unsaved.delete(oldest.id);
      }
      entry = { id, messages: [], records: noRecords(), closing: false, failed: false };
      this.unsaved.set(id, entry);
    }
    return entry;
  }

  private markClosed(id: string) {
    this.closedIds.add(id);
    if (this.closedIds.size > MAX_CLOSED_IDS) {
      const [oldest] = this.closedIds;
      this.closedIds.delete(oldest);
    }
  }

  private write(entry: UnsavedConversation) {
    // Com uma gravação em andamento, ela mesma continua com o que chegou depois
    entry.writing ??= this.drain(entry);
  }

  private async drain(entry: UnsavedConversation) {
    // Também garante que nada abaixo rode antes de entry.writing ser preenchido
    await this.database.whenChecked();
    try {
      while (entry.latest || entry.closing) {
        const repository = this.database.availableClient()?.conversations;
        if (!repository) return;
        const { latest, messages, records } = entry;
        const closed = this.closedIds.has(entry.id);
        if (latest) await repository.save(closed ? { ...latest, status: 'closed' } : latest, messages, records);
        else await repository.close(entry.id);

        entry.messages = without(entry.messages, messages);
        entry.records = {
          gaps: without(entry.records.gaps, records.gaps),
          alerts: without(entry.records.alerts, records.alerts),
          llmUsage: without(entry.records.llmUsage, records.llmUsage),
        };
        if (entry.latest === latest) entry.latest = undefined;
        if (closed) entry.closing = false;
        entry.failed = false;
      }
      this.unsaved.delete(entry.id);
    } catch (error) {
      if (!entry.failed) this.warn('failed to save a conversation: it will be retried', error);
      entry.failed = true;
    } finally {
      entry.writing = undefined;
    }
  }
}
