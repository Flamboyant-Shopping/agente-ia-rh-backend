import { randomUUID } from 'node:crypto';
import type { KnowledgeItem } from '../domain/types.js';
import { clearMemories, deleteMemory } from '../rag/memory.js';

// Sessões do simulador, só em memória

export type SessionState = 'aguardando-confirmacao' | 'identificado' | 'bloqueado' | 'com-atendente';

export interface Turn {
  question: string;
  replies: string[];
}

/** Mensagem do atendente humano (simulado na demonstração) */
export interface HumanAgentMessage {
  autor: 'atendente';
  texto: string;
  horario: string;
}

export interface Session {
  id: string;
  employeeId: string;
  state: SessionState;
  consecutiveUncertain: number;
  /** Últimas 10 trocas */
  history: Turn[];
  createdAt: Date;
  lastUsedAt: Date;
  /** Já pediu a confirmação de identidade */
  verificationRequested: boolean;
  /** Dúvidas enviadas antes da identificação (até 3, em ordem); a mais recente é respondida logo depois dela */
  pendingQuestions: string[];
  /** Respostas do atendente durante o transbordo */
  humanAgentMessages: HumanAgentMessage[];
  /** Tema e itens da última resposta resolvida nas camadas 6 ou 7, para entender continuações */
  lastAnswer?: { topic: string; usedItems: KnowledgeItem[]; confidence: number };
}

const EXPIRATION_MS = 2 * 60 * 60 * 1000;
const MAX_HISTORY = 10;

const sessions = new Map<string, Session>();

function clearExpired(now: number) {
  for (const [id, session] of sessions) {
    if (now - session.lastUsedAt.getTime() > EXPIRATION_MS) {
      sessions.delete(id);
      deleteMemory(id);
    }
  }
}

/** Devolve a sessão existente do perfil ou cria uma nova */
export function getOrCreateSession(employeeId: string, sessionId?: string): Session {
  const now = new Date();
  clearExpired(now.getTime());

  const existing = sessionId ? sessions.get(sessionId) : undefined;
  if (existing && existing.employeeId === employeeId) {
    existing.lastUsedAt = now;
    return existing;
  }

  const created: Session = {
    id: randomUUID(),
    employeeId,
    state: 'aguardando-confirmacao',
    consecutiveUncertain: 0,
    history: [],
    createdAt: now,
    lastUsedAt: now,
    verificationRequested: false,
    pendingQuestions: [],
    humanAgentMessages: [],
  };
  sessions.set(created.id, created);
  return created;
}

export function recordTurn(session: Session, turn: Turn) {
  session.history.push(turn);
  if (session.history.length > MAX_HISTORY) session.history.shift();
}

export function deleteSession(sessionId: string): boolean {
  deleteMemory(sessionId);
  return sessions.delete(sessionId);
}

/** Apaga todas as sessões (usado nos testes) */
export function clearSessions() {
  sessions.clear();
  clearMemories();
}

export function getSession(sessionId: string): Session | undefined {
  return sessions.get(sessionId);
}
