import type { RetentionPeriod } from '../retention/policy.js';

// Acesso às tabelas para a exclusão por prazo (os testes usam uma implementação em memória)

/** Ordem da exclusão: o banco não deixa apagar uma conversa que ainda tem mensagens */
export const RETENTION_TABLES = ['attempts', 'gaps', 'alerts', 'llmUsage', 'messages', 'conversations'] as const;
export type RetentionTable = (typeof RETENTION_TABLES)[number];

/** Prazo que vale para cada tabela: mensagens e conversas têm o mesmo */
export const periodOf = (table: RetentionTable): RetentionPeriod => (table === 'messages' ? 'conversations' : table);

export interface RetentionRepository {
  /** Quantos registros estão vencidos. As conversas em uso (activeIds) e as mensagens delas ficam de fora */
  count(table: RetentionTable, cutoff: Date, activeIds: string[]): Promise<number>;
  /** Exclui até limit registros vencidos e devolve quantos saíram */
  deleteBatch(table: RetentionTable, cutoff: Date, activeIds: string[], limit: number): Promise<number>;
  /** Conversas que continuam, mas têm mensagens vencidas: o contexto gravado pode repetir o texto delas */
  countContexts(cutoff: Date, activeIds: string[]): Promise<number>;
  /** Limpa o contexto de até limit dessas conversas. O lote seguinte continua depois de lastId; sem ele, acabou */
  clearContexts(
    cutoff: Date,
    activeIds: string[],
    limit: number,
    afterId?: string,
  ): Promise<{ cleared: number; lastId?: string }>;
}
