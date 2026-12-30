import { z } from 'zod';
import type { ConversationRecords } from './records.js';

// Formato gravado das conversas e mensagens. Os campos consultados têm coluna própria; o restante fica no JSON "state".

/** Aumente ao mudar o formato do estado, e converta ou recuse as versões antigas */
export const CONVERSATION_STATE_VERSION = 1;

const turnSchema = z.object({ question: z.string(), replies: z.array(z.string()) });
/** Marca do conteúdo de cada item usado, por id (KnowledgeBase.versions) */
const itemVersionsSchema = z.record(z.string(), z.string());

export const conversationStateSchema = z.object({
  version: z.literal(CONVERSATION_STATE_VERSION),
  sessionState: z.enum(['awaiting-verification', 'verified', 'locked', 'with-human-agent']),
  verificationRequested: z.boolean(),
  /** A identificação venceu: a próxima mensagem do colaborador pede os dados de novo */
  needsReverification: z.boolean(),
  /** Depois da nova confirmação, a conversa volta para o atendente */
  returnToHumanAgent: z.boolean(),
  /** Com o atendente, sem ter sido identificada */
  unverifiedHandoff: z.boolean().optional(),
  /** Identificador opaco de quem confirmou os dados pelo RM (security/identity.ts). Nunca o código da pessoa */
  personId: z.string().optional(),
  consecutiveUncertain: z.number().int().min(0),
  pendingQuestions: z.array(z.string()),
  /** Escritas antes da identificação e oferecidas na última resposta. Ausente quando não há nenhuma */
  offeredQuestions: z.array(z.string()).optional(),
  /** Pedidos de dados de outras pessoas. Só a quantidade, nunca de quem. Ausente quando não houve nenhum */
  otherPersonRequests: z.number().int().min(0).optional(),
  /** Últimas trocas da sessão */
  history: z.array(turnSchema),
  /** Trocas de conteúdo que vão para o Claude */
  memory: z.array(
    turnSchema.extend({
      /** Último dia em que a resposta vale (AAAA-MM-DD). Opcional: as conversas gravadas antes dele continuam válidas */
      validUntil: z.string().optional(),
      /** Sempre gravado, mesmo vazio. Ausente nas conversas antigas: não se sabe de que versão a resposta saiu */
      itemVersions: itemVersionsSchema.optional(),
    }),
  ),
  /** Último dia em que o resumo da memória vale; opcional pelo mesmo motivo */
  summaryValidUntil: z.string().optional(),
  /** Como itemVersions, para o resumo */
  summaryItemVersions: itemVersionsSchema.optional(),
  /** Só os ids dos itens: o conteúdo vem sempre da base atual */
  lastAnswer: z.object({ topic: z.string(), usedItemIds: z.array(z.string()), confidence: z.number() }).optional(),
});

export type ConversationState = z.infer<typeof conversationStateSchema>;

/** Estado sem nenhum texto da conversa. Um formato desconhecido, que já não pode ser retomado, fica vazio */
export function withoutContext(state: unknown): object {
  const { success, data } = conversationStateSchema.safeParse(state);
  if (!success) return {};
  const { version, sessionState, verificationRequested, needsReverification, returnToHumanAgent, consecutiveUncertain } = data;
  return {
    version,
    sessionState,
    verificationRequested,
    needsReverification,
    returnToHumanAgent,
    consecutiveUncertain,
    pendingQuestions: [],
    history: [],
    memory: [],
  } satisfies ConversationState;
}
export type StoredSessionState = ConversationState['sessionState'];
export type ConversationStatus = 'bot' | 'human_agent' | 'closed';

export interface StoredConversation {
  id: string;
  employeeId: string;
  channel: 'simulator';
  status: ConversationStatus;
  state: ConversationState;
  summary: string | null;
  createdAt: Date;
  lastMessageAt: Date;
}

export interface StoredMessage {
  /** Criado pela API: repetir uma gravação que falhou não duplica a mensagem */
  id: string;
  author: 'employee' | 'bot' | 'human_agent';
  text: string;
  layer: number | null;
  topic: string | null;
  createdAt: Date;
}

/** Conversa como veio do banco: o estado ainda não foi validado */
export type ConversationRow = Omit<StoredConversation, 'state'> & { state: unknown };

/** Acesso às tabelas (os testes usam uma implementação em memória) */
export interface ConversationRepository {
  /** Grava a conversa, as mensagens e os registros novos, tudo ou nada */
  save(conversation: StoredConversation, messages: StoredMessage[], records?: ConversationRecords): Promise<void>;
  /** Encerra sem apagar */
  close(conversationId: string): Promise<void>;
  /** Conversa não encerrada; com employeeId, só se for dele */
  findOpen(conversationId: string, employeeId?: string): Promise<ConversationRow | undefined>;
}
