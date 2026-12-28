import { randomUUID } from 'node:crypto';
import { findEmployee } from '../data/loader.js';
import type { ConversationRecorder } from '../database/conversation-recorder.js';
import {
  CONVERSATION_STATE_VERSION,
  type StoredConversation,
  type StoredMessage,
  type StoredSessionState,
} from '../database/conversation.js';
import type { ConversationRecords } from '../database/records.js';
import type { Employee } from '../domain/types.js';
import { env } from '../env.js';
import { ConversationMemory, EXPIRED_REPLY, memoryFor } from '../rag/memory.js';
import { cleanText, NOT_STORED_TEXT, toStorablePendingQuestion, toStorableText } from '../security/storable-text.js';
import { hasVerificationData } from '../security/verification-data.js';
import { takeRecords } from './records.js';
import {
  clearExpired,
  deleteSession,
  getOrCreateSession,
  getSession,
  restoreSession,
  type Session,
  type SessionState,
  type Turn,
} from './sessions.js';

// Cópia das conversas no banco e retomada depois de um reinício. A sessão em memória continua valendo durante a
// conversa. Sem banco, nada aqui tem efeito.

let recorder: ConversationRecorder | undefined;

/** Define o gravador das conversas; undefined quando não há DATABASE_URL */
export function setConversationRecorder(next: ConversationRecorder | undefined) {
  recorder = next;
}

/** O banco já usa os valores em inglês do glossário */
const STORED_STATES: Record<SessionState, StoredSessionState> = {
  'aguardando-confirmacao': 'awaiting-verification',
  identificado: 'verified',
  bloqueado: 'locked',
  'com-atendente': 'with-human-agent',
};
const SESSION_STATES = Object.fromEntries(
  Object.entries(STORED_STATES).map(([state, stored]) => [stored, state]),
) as Record<StoredSessionState, SessionState>;

function statusOf(session: Session): StoredConversation['status'] {
  // "Sair" e reiniciar tiram a sessão da memória
  if (getSession(session.id) !== session) return 'closed';
  return session.state === 'com-atendente' || session.returnToHumanAgent ? 'human_agent' : 'bot';
}

/** Troca da memória sem dados pessoais; com dados de confirmação, fica de fora */
function toStorableTurn({ question, replies, notStorable, validUntil, itemVersions = {} }: Turn, employee: Employee): Turn[] {
  // A pergunta da memória já vem sem os dados: quem avisa que eles estavam lá é a marca
  if (notStorable) return [];
  const storable = toStorableText(question, employee);
  if (storable === undefined || replies.some((reply) => hasVerificationData(reply, employee))) return [];
  return [{ question: storable, replies: replies.map(cleanText), ...(validUntil && { validUntil }), itemVersions }];
}

/** Troca gravada antes de a versão dos itens ser guardada: a resposta pode ser de um texto que já saiu da base */
const toResumedTurn = (turn: Turn): Turn =>
  turn.itemVersions ? turn : { question: turn.question, replies: [EXPIRED_REPLY], itemVersions: {} };

/** Memória gravada, sem as respostas e sem o resumo de versão desconhecida */
function toMemory({ state, summary }: StoredConversation): ConversationMemory {
  const { memory, summaryValidUntil, summaryItemVersions } = state;
  const turns = memory.map(toResumedTurn);
  if (summary === null || !summaryItemVersions) return new ConversationMemory(turns);
  return new ConversationMemory(turns, summary, summaryValidUntil, summaryItemVersions);
}

async function toStoredConversation(
  session: Session,
  employee: Employee,
  memory: ConversationMemory,
  lastMessageAt: Date,
): Promise<StoredConversation> {
  const turns = await memory.turns();
  const { lastAnswer } = session;
  const summary = memory.summary && !hasVerificationData(memory.summary, employee) ? cleanText(memory.summary) : null;
  return {
    id: session.id,
    employeeId: session.employeeId,
    channel: 'simulator',
    status: statusOf(session),
    summary,
    createdAt: session.createdAt,
    lastMessageAt,
    state: {
      version: CONVERSATION_STATE_VERSION,
      sessionState: STORED_STATES[session.state],
      verificationRequested: session.verificationRequested,
      needsReverification: session.needsReverification ?? false,
      returnToHumanAgent: session.returnToHumanAgent ?? false,
      consecutiveUncertain: session.consecutiveUncertain,
      pendingQuestions: session.pendingQuestions.flatMap((question) => toStorablePendingQuestion(question, employee) ?? []),
      // Troca sem a versão gravável não existe hoje; se aparecer, fica de fora em vez de ir sem máscara
      history: session.history.flatMap(({ stored }) => stored ?? []),
      memory: turns.flatMap((turn) => toStorableTurn(turn, employee)),
      ...(summary !== null && memory.summaryValidUntil && { summaryValidUntil: memory.summaryValidUntil }),
      ...(summary !== null && { summaryItemVersions: memory.summaryItemVersions ?? {} }),
      ...(lastAnswer && { lastAnswer }),
    },
  };
}

function toSession(stored: StoredConversation): Session {
  const { state } = stored;
  const verificationExpired = Date.now() - stored.lastMessageAt.getTime() >= env.VERIFICATION_TTL_MINUTES * 60 * 1000;
  const wasVerified = state.sessionState === 'verified' || state.sessionState === 'with-human-agent';
  return {
    id: stored.id,
    employeeId: stored.employeeId,
    state: SESSION_STATES[state.sessionState],
    consecutiveUncertain: state.consecutiveUncertain,
    history: state.history.map((turn) => ({ ...turn, stored: turn })),
    createdAt: stored.createdAt,
    lastUsedAt: new Date(),
    verificationRequested: state.verificationRequested,
    pendingQuestions: state.pendingQuestions,
    // Só para exibição na demonstração: ficam na tabela de mensagens
    humanAgentMessages: [],
    // A camada 7 confere os itens na base atual antes de usar
    lastAnswer: state.lastAnswer,
    needsReverification: state.needsReverification || (wasVerified && verificationExpired),
    returnToHumanAgent: state.returnToHumanAgent,
  };
}

/** Sessão em memória ou, se não estiver, a conversa gravada no banco. Encerrada ou inexistente: undefined */
export async function findOrResumeSession(sessionId: string, employeeId?: string): Promise<Session | undefined> {
  const inMemory = getSession(sessionId);
  if (inMemory) return inMemory;
  const stored = await recorder?.find(sessionId, employeeId);
  if (!stored || !findEmployee(stored.employeeId)) return undefined;
  return restoreSession(toSession(stored), toMemory(stored));
}

/** Sessão para uma mensagem do colaborador: a que está em memória, a retomada do banco ou uma nova */
export async function openSession(employee: Employee, sessionId?: string): Promise<Session> {
  clearExpired(Date.now());
  if (sessionId) await findOrResumeSession(sessionId, employee.id);
  const session = getOrCreateSession(employee.id, sessionId);
  if (session.needsReverification) {
    session.returnToHumanAgent = session.state === 'com-atendente';
    session.state = 'aguardando-confirmacao';
    session.verificationRequested = false;
    session.needsReverification = false;
  }
  return session;
}

/** Encerra a conversa na memória e no banco. Devolve se ela existia e estava aberta */
export async function closeConversation(sessionId: string): Promise<boolean> {
  const existed = deleteSession(sessionId) || (await recorder?.find(sessionId)) !== undefined;
  recorder?.close(sessionId);
  return existed;
}

/** Agenda a gravação; uma falha aqui nunca chega à resposta */
async function save(
  session: Session,
  employee: Employee,
  memory: ConversationMemory,
  messages: StoredMessage[],
  lastMessageAt: Date,
  records?: ConversationRecords,
) {
  if (!recorder) return;
  try {
    recorder.save(await toStoredConversation(session, employee, memory, lastMessageAt), messages, records);
  } catch (error) {
    recorder.warn('failed to prepare a conversation', error);
  }
}

/** Grava a troca entre o colaborador e o bot, com os registros dela. Os textos chegam prontos, sem dados pessoais */
export async function recordExchange(exchange: {
  session: Session;
  employee: Employee;
  /** A memória do começo da mensagem: "sair" já a apagou */
  memory: ConversationMemory;
  receivedAt: Date;
  /** Ausente quando a mensagem não pode ser gravada (identificação) */
  question?: string;
  /** Mensagem depois da identificação com dados de confirmação: grava só o texto fixo, o autor e o horário */
  questionOmitted: boolean;
  replies: string[];
  layer: number;
  topic?: string;
}) {
  const { session, employee, memory, receivedAt, question, questionOmitted, replies, layer, topic = null } = exchange;
  // Horários sempre crescentes: a ordem das mensagens vem deles
  const firstReplyAt = Math.max(Date.now(), receivedAt.getTime() + 1);
  const messages: StoredMessage[] = replies.map((text, index) => ({
    id: randomUUID(),
    author: 'bot',
    text,
    layer,
    topic,
    createdAt: new Date(firstReplyAt + index),
  }));
  const fromEmployee = { id: randomUUID(), author: 'employee' as const, createdAt: receivedAt };
  if (questionOmitted) messages.unshift({ ...fromEmployee, text: NOT_STORED_TEXT, layer: null, topic: null });
  else if (question?.trim()) messages.unshift({ ...fromEmployee, text: question, layer, topic });
  // Sem banco, os registros são só descartados daqui: as listas das rotas continuam em memória
  const records = takeRecords(session.id, messages[0]?.author === 'employee' ? fromEmployee.id : null);
  await save(session, employee, memory, messages, messages.at(-1)?.createdAt ?? receivedAt, records);
}

/** Grava a mensagem do atendente ou o aviso do bot no fim do atendimento */
export async function recordHumanAgentStep(session: Session, author: 'human_agent' | 'bot', text: string) {
  const employee = findEmployee(session.employeeId);
  if (!employee) return;
  const createdAt = new Date();
  // O atendente pode repetir dados do colaborador: vale a mesma proteção
  const storable = author === 'bot' ? text : toStorableText(text, employee);
  const messages: StoredMessage[] =
    storable === undefined ? [] : [{ id: randomUUID(), author, text: storable, layer: null, topic: null, createdAt }];
  await save(session, employee, memoryFor(session.id), messages, createdAt);
}
