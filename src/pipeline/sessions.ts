import { randomUUID } from 'node:crypto';
import { clearMemories, deleteMemory, restoreMemory, type ConversationMemory } from '../rag/memory.js';
import { clearIdentities, forgetIdentity } from './identities.js';
import type { OwnDataQuestion } from './own-data-question.js';

// Sessões do simulador, em memória. A cópia no banco e a retomada ficam em conversation-persistence.ts

export type SessionState = 'aguardando-confirmacao' | 'identificado' | 'bloqueado' | 'com-atendente';

/** Marca do conteúdo (KnowledgeBase.versions) de cada item que entrou num texto, por id do item */
export type ItemVersions = Readonly<Record<string, string>>;

export interface Turn {
  question: string;
  replies: string[];
  /** A mesma troca sem dados pessoais, para gravar no banco */
  stored?: { question: string; replies: string[] };
  /** A mensagem veio com dados de confirmação: a troca fica só na memória do processo, já sem eles */
  notStorable?: true;
  /** Último dia em que a resposta vale: o menor prazo entre os itens usados; ausente se nenhum tem prazo */
  validUntil?: string;
  /** Itens de onde a resposta pode ter saído, com a versão de cada um; ausente se não saiu de nenhum */
  itemVersions?: ItemVersions;
}

/** Mensagem do atendente humano (simulado na demonstração) */
export interface HumanAgentMessage {
  autor: 'atendente';
  texto: string;
  horario: string;
}

/** Pergunta sobre um dado ligado ao salário, à espera de uma confirmação recente */
export interface HeldQuestion {
  /** Como foi escrita. Já entrou na tabela de mensagens quando foi feita */
  question: string;
  /** O que ela pede: "e o INSS?" só era entendida logo depois da resposta anterior */
  asked: OwnDataQuestion;
  /** A próxima mensagem é a primeira depois do pedido da confirmação */
  isNext: boolean;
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
  /** Dúvidas enviadas antes da identificação (até 3, em ordem); uma é respondida logo depois dela (pending-questions.ts) */
  pendingQuestions: string[];
  /** As outras, que a última resposta ofereceu responder ("Quer que eu responda?"). Só valem na mensagem seguinte */
  offeredQuestions?: string[];
  /** Só com a sessão identificada. Fica só na memória: perde-se num reinício */
  heldQuestion?: HeldQuestion;
  /** Pedidos de dados de outra pessoa nesta conversa (other-person.ts) */
  otherPersonRequests?: number;
  /** O último pedido que chegou à camada 4 era sobre outra pessoa: "e o da Maria?" continua nele. Só na memória */
  askedAboutAnotherPerson?: boolean;
  /** Respostas do atendente durante o transbordo */
  humanAgentMessages: HumanAgentMessage[];
  /**
   * Tema e itens da última resposta resolvida nas camadas 6 ou 7, para entender continuações. Só os ids: a base pode
   * mudar entre as mensagens, e quem usa procura os itens na base atual (camada 7)
   */
  lastAnswer?: { topic: string; usedItemIds: string[]; confidence: number };
  /** Conversa retomada com a identificação vencida: a próxima mensagem do colaborador pede os dados de novo */
  needsReverification?: boolean;
  /** Estava com o atendente quando a identificação venceu: volta para ele depois da nova confirmação */
  returnToHumanAgent?: boolean;
  /** Quem confirmou os dados pelo RM (Identity.personId): se outra pessoa confirmar no mesmo celular, a conversa é outra */
  personId?: string;
  /** Os dados são de mais de uma pessoa: "atendente" passa a valer antes da confirmação */
  humanAgentOffered?: boolean;
  /** Foi para o atendente sem ter sido identificada, pelo motivo acima */
  unverifiedHandoff?: boolean;
}

/** Já passou pela confirmação, mesmo que ela tenha vencido */
export const isVerifiedSession = ({ state, unverifiedHandoff }: Session): boolean =>
  state === 'identificado' || (state === 'com-atendente' && !unverifiedHandoff);

/** Fim do atendimento humano. Quem chegou a ele sem confirmar os dados continua sem confirmação */
export function endHumanAgentService(session: Session) {
  session.state = session.unverifiedHandoff ? 'aguardando-confirmacao' : 'identificado';
  session.unverifiedHandoff = undefined;
  session.consecutiveUncertain = 0;
}

const EXPIRATION_MS = 2 * 60 * 60 * 1000;
const MAX_HISTORY = 10;

const sessions = new Map<string, Session>();

const isExpired = (session: Session, now: number) => now - session.lastUsedAt.getTime() > EXPIRATION_MS;

/**
 * Tira da memória as sessões sem uso há mais de 2 horas. A identificação pelo RM tem prazo próprio e fica: a conversa volta
 * do banco sem pedir os dados de novo
 */
export function clearExpired(now: number) {
  for (const [id, session] of sessions) {
    if (isExpired(session, now)) {
      sessions.delete(id);
      deleteMemory(id);
    }
  }
}

/** Sessões em uso: a exclusão por prazo não mexe nelas, porque a próxima gravação traria os dados de volta */
export function activeSessionIds(now: number): string[] {
  return [...sessions.values()].filter((session) => !isExpired(session, now)).map(({ id }) => id);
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

/** Põe na memória uma sessão retomada do banco. Se outra requisição já a retomou, vale a que está em uso */
export function restoreSession(session: Session, memory: ConversationMemory): Session {
  const existing = sessions.get(session.id);
  if (existing) return existing;
  sessions.set(session.id, session);
  restoreMemory(session.id, memory);
  return session;
}

/** No histórico, no lugar de uma mensagem com dados de confirmação */
export const OMITTED_MESSAGE = '(dados de identificação omitidos)';

/**
 * No histórico, no lugar de uma pergunta que não pode ser usada nas próximas mensagens (LayerResult.privateQuestion). Uma
 * marca por assunto: "quero marcar" só fala de férias depois de uma resposta sobre elas. O texto fica gravado nas conversas
 */
export const PRIVATE_QUESTIONS = {
  vacation: '(pergunta sobre dados do RM, omitida)',
  benefits: '(pergunta sobre benefícios, omitida)',
  payment: '(pergunta sobre pagamento e cadastro, omitida)',
  // O agente perguntou qual vale a pessoa quer consultar: a próxima mensagem pode ser só "alimentação"
  'which-allowance': '(pergunta sobre o vale, sem dizer qual, omitida)',
} as const;

export type PrivateSubject = keyof typeof PRIVATE_QUESTIONS;

/** Última pergunta do histórico, sem contar as mensagens de identificação */
export function previousQuestion(session: Session): string | undefined {
  return session.history.filter(({ question }) => question !== OMITTED_MESSAGE).at(-1)?.question;
}

/** Assunto da última pergunta, quando ela era reservada */
export function previousPrivateSubject(session: Session): PrivateSubject | undefined {
  const previous = previousQuestion(session);
  return (Object.keys(PRIVATE_QUESTIONS) as PrivateSubject[]).find((subject) => PRIVATE_QUESTIONS[subject] === previous);
}

export function recordTurn(session: Session, turn: Turn) {
  session.history.push(turn);
  if (session.history.length > MAX_HISTORY) session.history.shift();
}

export function deleteSession(sessionId: string): boolean {
  deleteMemory(sessionId);
  forgetIdentity(sessionId);
  return sessions.delete(sessionId);
}

/** Apaga todas as sessões (usado nos testes) */
export function clearSessions() {
  sessions.clear();
  clearIdentities();
  clearMemories();
}

export function getSession(sessionId: string): Session | undefined {
  return sessions.get(sessionId);
}
