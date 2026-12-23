import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationRecorder, LOOKUP_TIMEOUT_MS } from '../src/database/conversation-recorder.js';
import type { StoredConversation, StoredMessage } from '../src/database/conversation.js';
import { PrismaConversationRepository } from '../src/database/prisma-conversation-repository.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { MemoryConversationRepository } from './helpers/memory-conversations.js';

// Gravação em segundo plano das conversas, com o banco em memória:
// - uma gravação por vez em cada conversa, em ordem; o encerramento espera as pendentes
// - banco fora do ar e falha: nada se perde, um aviso por sequência de falhas, sem o texto da conversa
// - conversa encerrada não reabre nem é encontrada
// - comandos enviados ao Prisma (o cliente é falso)

const ID = randomUUID();

function conversation(changes: Partial<StoredConversation> = {}): StoredConversation {
  return {
    id: ID,
    employeeId: 'bruno',
    channel: 'simulator',
    status: 'bot',
    summary: null,
    createdAt: new Date(),
    lastMessageAt: new Date(),
    state: {
      version: 1,
      sessionState: 'verified',
      verificationRequested: true,
      needsReverification: false,
      returnToHumanAgent: false,
      consecutiveUncertain: 0,
      pendingQuestions: [],
      history: [],
      memory: [],
    },
    ...changes,
  };
}

const message = (text: string): StoredMessage => ({
  id: randomUUID(),
  author: 'employee',
  text,
  layer: 6,
  topic: null,
  createdAt: new Date(),
});

describe('ConversationRecorder', () => {
  let repository: MemoryConversationRepository;
  let available: boolean;
  let recorder: ConversationRecorder;
  const warn = vi.fn<(text: string) => void>();
  const savedTexts = () => repository.messages.map(({ text }) => text);

  beforeEach(() => {
    warn.mockClear();
    available = true;
    repository = new MemoryConversationRepository();
    recorder = new ConversationRecorder(
      {
        whenChecked: async () => {},
        availableClient: () => (available ? { conversations: repository } : undefined),
      },
      { warn },
    );
  });

  afterEach(() => vi.useRealTimers());

  it('as gravações da mesma conversa acontecem uma por vez e em ordem, e o encerramento espera todas', async () => {
    const save = repository.save.bind(repository);
    let running = 0;
    let maxRunning = 0;
    vi.spyOn(repository, 'save').mockImplementation(async (...args) => {
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await save(...args);
      running--;
    });

    recorder.save(conversation({ summary: 'primeiro' }), [message('1')]);
    await new Promise((resolve) => setTimeout(resolve, 1));
    recorder.save(conversation({ summary: 'segundo' }), [message('2')]);
    recorder.save(conversation({ summary: 'terceiro' }), [message('3')]);
    await recorder.waitForWrites();

    expect(maxRunning).toBe(1);
    expect(savedTexts()).toEqual(['1', '2', '3']);
    expect(repository.conversations.get(ID)?.summary).toBe('terceiro');
  });

  it('banco fora do ar: guarda em memória, sem aviso por mensagem, e grava quando ele volta', async () => {
    available = false;
    recorder.save(conversation(), [message('1')]);
    recorder.save(conversation(), [message('2')]);
    await recorder.waitForWrites();
    expect(repository.conversations.size).toBe(0);
    expect(warn).not.toHaveBeenCalled();

    available = true;
    recorder.flush();
    await recorder.waitForWrites();
    expect(savedTexts()).toEqual(['1', '2']);
  });

  it('falha ao gravar: um aviso, sem o texto da conversa, e as mensagens vão na próxima', async () => {
    repository.saveError = Object.assign(new Error('Invalid invocation: { text: "segredo" }'), { code: 'P2010' });
    recorder.save(conversation(), [message('segredo')]);
    await recorder.waitForWrites();
    recorder.save(conversation(), [message('outra')]);
    await recorder.waitForWrites();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('P2010');
    expect(warn.mock.calls[0][0]).not.toContain('segredo');

    repository.saveError = undefined;
    recorder.flush();
    await recorder.waitForWrites();
    expect(savedTexts()).toEqual(['segredo', 'outra']);
  });

  it('conversa encerrada não é encontrada, mesmo antes de o encerramento chegar ao banco, e não reabre', async () => {
    recorder.save(conversation(), [message('1')]);
    await recorder.waitForWrites();
    expect(await recorder.find(ID, 'bruno')).toBeDefined();

    repository.saveError = new Error('falha');
    recorder.close(ID);
    await recorder.waitForWrites();
    expect(await recorder.find(ID, 'bruno')).toBeUndefined();

    // Resposta que ainda estava em andamento quando a conversa foi encerrada
    repository.saveError = undefined;
    recorder.save(conversation(), [message('2')]);
    await recorder.waitForWrites();
    expect(repository.conversations.get(ID)?.status).toBe('closed');
    expect(savedTexts()).toEqual(['1', '2']);
  });

  it('busca: id que não é UUID nem chega ao banco; falha e estado de outra versão viram sessão nova, com aviso', async () => {
    const findOpen = vi.spyOn(repository, 'findOpen');
    expect(await recorder.find('nao-existe')).toBeUndefined();
    expect(findOpen).not.toHaveBeenCalled();

    const { state } = conversation();
    repository.conversations.set(ID, { ...conversation(), state: { ...state, version: 99 } });
    expect(await recorder.find(ID)).toBeUndefined();
    findOpen.mockRejectedValueOnce(new Error('falha'));
    expect(await recorder.find(ID)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('busca que demora não segura o atendimento', async () => {
    vi.useFakeTimers();
    vi.spyOn(repository, 'findOpen').mockImplementation(() => new Promise(() => {}));
    const search = recorder.find(ID);
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS);
    expect(await search).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('PrismaConversationRepository', () => {
  const prisma = {
    $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
    conversation: { upsert: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({})), findFirst: vi.fn(async () => null) },
    message: { createMany: vi.fn(async () => ({})) },
  };
  const repository = new PrismaConversationRepository(prisma as unknown as PrismaClient);

  it('grava conversa e mensagens na mesma transação, sem duplicar numa repetição', async () => {
    const stored = conversation();
    const sent = message('oi');
    await repository.save(stored, [sent]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.upsert).toHaveBeenCalledWith({
      where: { id: ID },
      create: stored,
      update: { status: 'bot', summary: null, lastMessageAt: stored.lastMessageAt, state: stored.state },
    });
    expect(prisma.message.createMany).toHaveBeenCalledWith({
      data: [{ ...sent, conversationId: ID }],
      skipDuplicates: true,
    });
  });

  it('encerra sem apagar e só busca conversa aberta do colaborador', async () => {
    await repository.close(ID);
    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({ where: { id: ID }, data: { status: 'closed' } });
    expect(await repository.findOpen(ID, 'bruno')).toBeUndefined();
    expect(prisma.conversation.findFirst).toHaveBeenCalledWith({
      where: { id: ID, status: { not: 'closed' }, employeeId: 'bruno' },
    });
  });
});
