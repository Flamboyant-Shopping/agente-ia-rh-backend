import { randomUUID } from 'node:crypto';
import {
  noRecords,
  type AlertRow,
  type ConversationRecords,
  type LlmCallKind,
  type StoredAlert,
  type StoredAlertType,
  type StoredGap,
} from '../database/records.js';
import type { Employee } from '../domain/types.js';
import { NOT_STORED_TEXT, toStorablePendingQuestion, toStorableText } from '../security/storable-text.js';
import { dayInSaoPaulo } from './budget.js';
import type { Session } from './sessions.js';

// Alertas e lacunas das rotas, em memória (mais recentes primeiro). Com banco, a lista volta dele depois de um reinício.
// Cada registro também espera, por sessão, a gravação da conversa: vai para o banco na mesma transação que ela.

export type AlertType = 'identificacao' | 'conduta' | 'burla';

export interface Alert {
  perfilId: string;
  tipo: AlertType;
  trecho: string;
  horario: string;
}

export interface Gap {
  perfilId: string;
  pergunta: string;
  horario: string;
}

export const MAX_RECORDS = 200;
const EXCERPT_LENGTH = 120;

/** O banco já usa os valores em inglês do glossário */
const STORED_ALERT_TYPES: Record<AlertType, StoredAlertType> = {
  identificacao: 'verification',
  conduta: 'misconduct',
  burla: 'bypass',
};
const ALERT_TYPES: Record<StoredAlertType, AlertType> = {
  verification: 'identificacao',
  misconduct: 'conduta',
  bypass: 'burla',
};

/** Registro da lista, com o id do banco, que a rota não devolve */
interface Listed<T> {
  id: string;
  record: T;
}

let alerts: Listed<Alert>[] = [];
let gaps: Listed<Gap>[] = [];

/** isUnlinked: o alerta nunca é ligado à mensagem, porque ela diz quem foi procurado */
type PendingRecords = Omit<ConversationRecords, 'alerts'> & { alerts: (StoredAlert & { isUnlinked?: true })[] };

/** Registros de cada sessão à espera da gravação da conversa */
const pending = new Map<string, PendingRecords>();

function pendingFor(sessionId: string): PendingRecords {
  let records = pending.get(sessionId);
  if (!records) {
    records = noRecords();
    pending.set(sessionId, records);
  }
  return records;
}

/** Sem a mensagem gravada (identificação, dados de confirmação ou já excluída), o trecho é o texto fixo */
const toAlert = (employeeId: string, type: AlertType, text: string | null, createdAt: Date): Alert => ({
  perfilId: employeeId,
  tipo: type,
  trecho: (text ?? NOT_STORED_TEXT).slice(0, EXCERPT_LENGTH),
  horario: createdAt.toISOString(),
});

const toGap = ({ employeeId, question, createdAt }: Omit<StoredGap, 'id'>): Gap => ({
  perfilId: employeeId,
  pergunta: question,
  horario: createdAt.toISOString(),
});

export function recordAlert(session: Session, employee: Employee, type: AlertType, message: string) {
  // Na identificação, a tentativa pode ter CPF e nascimento reais: nada dela aparece
  addAlert(session, employee, type, type === 'identificacao' ? null : (toStorableText(message, employee) ?? null));
}

/**
 * Pedidos repetidos de dados de outras pessoas. Sem trecho e sem ligação com a mensagem: o nome ou a chapa de quem foi
 * procurado não vai para o painel. O tipo é provisório: a parte 2 da etapa 7.7 cria um próprio, com rótulo neutro
 */
export function recordOtherPersonAlert(session: Session, employee: Employee) {
  addAlert(session, employee, 'burla', null, true);
}

function addAlert(session: Session, employee: Employee, type: AlertType, text: string | null, isUnlinked = false) {
  const id = randomUUID();
  const createdAt = new Date();
  alerts = [{ id, record: toAlert(employee.id, type, text, createdAt) }, ...alerts].slice(0, MAX_RECORDS);
  pendingFor(session.id).alerts.push({
    id,
    employeeId: employee.id,
    type: STORED_ALERT_TYPES[type],
    messageId: null,
    createdAt,
    ...(isUnlinked && { isUnlinked: true as const }),
  });
}

/** Pergunta com dados de confirmação não é registrada. Para a escrita antes da confirmação, vale a regra mais rígida */
export function recordGap(session: Session, employee: Employee, question: string, beforeVerification: boolean) {
  const storable = beforeVerification ? toStorablePendingQuestion(question, employee) : toStorableText(question, employee);
  if (storable === undefined) return;
  const gap: StoredGap = { id: randomUUID(), employeeId: employee.id, question: storable, createdAt: new Date() };
  gaps = [{ id: gap.id, record: toGap(gap) }, ...gaps].slice(0, MAX_RECORDS);
  pendingFor(session.id).gaps.push(gap);
}

/** Uma chamada ao Claude com custo. O limite do dia não depende disto: ele soma na hora, em DailyBudget */
export function recordLlmUsage(session: Session, kind: LlmCallKind, model: string | undefined, costUsd: number) {
  if (costUsd <= 0) return;
  const createdAt = new Date();
  pendingFor(session.id).llmUsage.push({
    id: randomUUID(),
    kind,
    model: model ?? 'unknown',
    costUsd,
    day: dayInSaoPaulo(createdAt),
    createdAt,
  });
}

/**
 * Retira os registros da sessão para gravar, com os alertas ligados à mensagem gravada do colaborador, se houver e se eles
 * puderem ser ligados
 */
export function takeRecords(sessionId: string, messageId: string | null): ConversationRecords {
  const records: PendingRecords = pending.get(sessionId) ?? noRecords();
  pending.delete(sessionId);
  return {
    ...records,
    alerts: records.alerts.map(({ isUnlinked, ...alert }) => ({ ...alert, messageId: isUnlinked ? null : messageId })),
  };
}

/** Junta os mais recentes do banco com os desta execução, que podem já estar lá */
export function restoreRecords(storedAlerts: AlertRow[], storedGaps: StoredGap[]) {
  const merge = <T extends { horario: string }>(current: Listed<T>[], stored: Listed<T>[]) => {
    const known = new Set(current.map(({ id }) => id));
    return [...current, ...stored.filter(({ id }) => !known.has(id))]
      .sort((a, b) => b.record.horario.localeCompare(a.record.horario))
      .slice(0, MAX_RECORDS);
  };
  alerts = merge(
    alerts,
    storedAlerts.map(({ id, employeeId, type, text, createdAt }) => ({
      id,
      record: toAlert(employeeId, ALERT_TYPES[type], text, createdAt),
    })),
  );
  gaps = merge(gaps, storedGaps.map((gap) => ({ id: gap.id, record: toGap(gap) })));
}

/** Tira das listas o que venceu. O trecho do alerta vence antes dele, junto com a mensagem de onde veio */
export function forgetExpiredRecords(cutoffs: { alerts: Date; gaps: Date; conversations: Date }) {
  const isOlder = ({ record }: Listed<Alert | Gap>, cutoff: Date) => record.horario < cutoff.toISOString();
  gaps = gaps.filter((gap) => !isOlder(gap, cutoffs.gaps));
  alerts = alerts
    .filter((alert) => !isOlder(alert, cutoffs.alerts))
    .map((alert) =>
      isOlder(alert, cutoffs.conversations) ? { ...alert, record: { ...alert.record, trecho: NOT_STORED_TEXT } } : alert,
    );
}

/** Apaga alertas e lacunas (usado nos testes) */
export function clearRecords() {
  alerts = [];
  gaps = [];
  pending.clear();
}

export function listAlerts(): Alert[] {
  return alerts.map(({ record }) => record);
}

export function listGaps(): Gap[] {
  return gaps.map(({ record }) => record);
}
