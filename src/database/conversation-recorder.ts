import {
  conversationStateSchema,
  type ConversationRepository,
  type StoredConversation,
  type StoredMessage,
} from './conversation.js';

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
  closing: boolean;
  /** Já avisou desta sequência de falhas */
  failed: boolean;
  writing?: Promise<void>;
}

/** Só o tipo e o código: a mensagem de erro do Prisma ou do banco pode trazer o texto da conversa */
function errorLabel(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? `${error.name} ${code}` : error.name;
}

export class ConversationRecorder {
  private readonly unsaved = new Map<string, UnsavedConversation>();
  /** Encerradas nesta execução: não voltam, mesmo que o encerramento ainda não tenha chegado ao banco */
  private readonly closedIds = new Set<string>();

  constructor(
    private readonly database: ConversationDatabase,
    private readonly logger: { warn(message: string): void },
  ) {}

  /** Agenda a gravação da conversa e das mensagens novas, sem esperar */
  save(conversation: StoredConversation, messages: StoredMessage[]) {
    if (conversation.status === 'closed') this.markClosed(conversation.id);
    const entry = this.entryFor(conversation.id);
    entry.latest = conversation;
    entry.messages = [...entry.messages, ...messages].slice(-MAX_UNSAVED_MESSAGES);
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
      if (!row || this.closedIds.has(conversationId)) return undefined;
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
      entry = { id, messages: [], closing: false, failed: false };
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
        const { latest, messages } = entry;
        const closed = this.closedIds.has(entry.id);
        if (latest) await repository.save(closed ? { ...latest, status: 'closed' } : latest, messages);
        else await repository.close(entry.id);

        const saved = new Set(messages);
        entry.messages = entry.messages.filter((message) => !saved.has(message));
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
