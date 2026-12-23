// Formato gravado das lacunas, dos alertas, das tentativas de identificação e do gasto com o Claude

export type StoredAlertType = 'verification' | 'misconduct' | 'bypass';
export type LlmCallKind = 'rewrite' | 'summary' | 'answer';

/** Os ids são criados pela API: repetir uma gravação que falhou não duplica o registro */
export interface StoredGap {
  id: string;
  employeeId: string;
  /** Já mascarada */
  question: string;
  createdAt: Date;
}

/** Sem texto: o trecho vem da mensagem ligada */
export interface StoredAlert {
  id: string;
  employeeId: string;
  type: StoredAlertType;
  messageId: string | null;
  createdAt: Date;
}

export interface StoredLlmUsage {
  id: string;
  kind: LlmCallKind;
  model: string;
  costUsd: number;
  /** "AAAA-MM-DD" em Brasília */
  day: string;
  createdAt: Date;
}

/** Registros de uma conversa, gravados na mesma transação que ela */
export interface ConversationRecords {
  gaps: StoredGap[];
  alerts: StoredAlert[];
  llmUsage: StoredLlmUsage[];
}

export const noRecords = (): ConversationRecords => ({ gaps: [], alerts: [], llmUsage: [] });

/** Situação atual de um colaborador na identificação */
export interface StoredIdentificationAttempts {
  employeeId: string;
  failedAttempts: number;
  lockedUntil: Date | null;
  updatedAt: Date;
}

/** Alerta com o texto da mensagem ligada; nulo quando ela não foi gravada ou já foi excluída */
export type AlertRow = Omit<StoredAlert, 'messageId'> & { text: string | null };

/** Leituras da subida e gravação das tentativas (os testes usam uma implementação em memória) */
export interface RecordsRepository {
  /** Mais recentes primeiro */
  recentGaps(limit: number): Promise<StoredGap[]>;
  recentAlerts(limit: number): Promise<AlertRow[]>;
  /** Soma do gasto do dia ("AAAA-MM-DD"), só das chamadas anteriores a um horário */
  spentBefore(day: string, before: Date): Promise<number>;
  identificationAttempts(): Promise<StoredIdentificationAttempts[]>;
  saveIdentificationAttempts(rows: StoredIdentificationAttempts[]): Promise<void>;
}
