import { env } from '../env.js';

// Controle por perfil (no produto real, por telefone): tentativas de confirmação, bloqueio e mensagens do último minuto.
// Abrir sessão nova ou reiniciar a conversa não zera nada disto. Tentativas e bloqueios sobrevivem ao reinício
// (RuntimeState grava a cada mudança); as mensagens do último minuto ficam só em memória (janela curta).

export const MAX_ATTEMPTS = 3;
const WINDOW_MS = 60 * 1000;

interface EmployeeRecord {
  /** Confirmações erradas acumuladas desde o último acerto ou bloqueio vencido */
  failedAttempts: number;
  /** Horário (ms) até quando o perfil fica bloqueado */
  lockedUntil?: number;
  /** Horários das mensagens do último minuto */
  recentMessages: number[];
}

const records = new Map<string, EmployeeRecord>();

/** Avisado quando tentativas ou bloqueios mudam (o RuntimeState grava o snapshot) */
let onChange: (() => void) | undefined;

export function setEmployeeControlOnChange(callback: (() => void) | undefined) {
  onChange = callback;
}

/** Tentativas e bloqueio salvos de um perfil */
export interface SavedEmployeeControl {
  tentativasErradas: number;
  bloqueadoAte?: number;
}

function recordFor(employeeId: string): EmployeeRecord {
  let record = records.get(employeeId);
  if (!record) {
    record = { failedAttempts: 0, recentMessages: [] };
    records.set(employeeId, record);
  }
  // Bloqueio vencido: as tentativas zeram
  if (record.lockedUntil !== undefined && Date.now() >= record.lockedUntil) {
    record.lockedUntil = undefined;
    record.failedAttempts = 0;
    onChange?.();
  }
  return record;
}

export function isLocked(employeeId: string): boolean {
  return recordFor(employeeId).lockedUntil !== undefined;
}

/** Soma uma confirmação errada; na 3ª, bloqueia por BLOQUEIO_MINUTOS. Devolve as tentativas restantes. */
export function recordFailedAttempt(employeeId: string): number {
  const record = recordFor(employeeId);
  record.failedAttempts += 1;
  if (record.failedAttempts >= MAX_ATTEMPTS) {
    record.lockedUntil = Date.now() + env.BLOQUEIO_MINUTOS * 60 * 1000;
  }
  onChange?.();
  return Math.max(0, MAX_ATTEMPTS - record.failedAttempts);
}

export function resetAttempts(employeeId: string) {
  const record = recordFor(employeeId);
  if (record.failedAttempts === 0) return;
  record.failedAttempts = 0;
  onChange?.();
}

/** Libera o perfil (na demonstração, pela rota; no produto, pelo RH). Devolve se havia bloqueio. */
export function unlockEmployee(employeeId: string): boolean {
  const record = recordFor(employeeId);
  const wasLocked = record.lockedUntil !== undefined;
  record.lockedUntil = undefined;
  record.failedAttempts = 0;
  onChange?.();
  return wasLocked;
}

/** Registra uma mensagem do perfil e devolve quantas ele mandou no último minuto, contando esta */
export function recordMessage(employeeId: string): number {
  const record = recordFor(employeeId);
  const now = Date.now();
  record.recentMessages = [...record.recentMessages.filter((t) => now - t < WINDOW_MS), now];
  return record.recentMessages.length;
}

/** Mensagens do perfil no último minuto, sem registrar uma nova (modo atendente) */
export function countMessages(employeeId: string): number {
  const now = Date.now();
  return recordFor(employeeId).recentMessages.filter((t) => now - t < WINDOW_MS).length;
}

/** Apaga todos os registros (usado nos testes) */
export function clearEmployeeControl() {
  records.clear();
  onChange?.();
}

/** Tentativas e bloqueios vigentes, para salvar (perfis sem tentativa nem bloqueio ficam de fora) */
export function exportEmployeeControl(): Record<string, SavedEmployeeControl> {
  const now = Date.now();
  const saved: Record<string, SavedEmployeeControl> = {};
  for (const [employeeId, { failedAttempts, lockedUntil }] of records) {
    const locked = lockedUntil !== undefined && now < lockedUntil;
    if (locked) saved[employeeId] = { tentativasErradas: failedAttempts, bloqueadoAte: lockedUntil };
    else if (lockedUntil === undefined && failedAttempts > 0) saved[employeeId] = { tentativasErradas: failedAttempts };
  }
  return saved;
}

/** Restaura o que foi salvo; bloqueios já vencidos são descartados (o perfil volta com as tentativas zeradas) */
export function restoreEmployeeControl(saved: Record<string, SavedEmployeeControl>) {
  const now = Date.now();
  for (const [employeeId, { tentativasErradas, bloqueadoAte }] of Object.entries(saved)) {
    if (bloqueadoAte !== undefined && now >= bloqueadoAte) continue;
    records.set(employeeId, { failedAttempts: tentativasErradas, lockedUntil: bloqueadoAte, recentMessages: [] });
  }
}
