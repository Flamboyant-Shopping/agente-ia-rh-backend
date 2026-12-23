import type { StoredIdentificationAttempts } from '../database/records.js';
import { env } from '../env.js';

// Controle por perfil (no produto real, por telefone): tentativas de confirmação, bloqueio e mensagens do último minuto.
// Abrir sessão nova ou reiniciar a conversa não zera nada disto. Tentativas e bloqueios sobrevivem ao reinício
// (gravados no arquivo e no banco a cada mudança); as mensagens do último minuto ficam só em memória (janela curta).

export const MAX_ATTEMPTS = 3;
const WINDOW_MS = 60 * 1000;

interface EmployeeRecord {
  /** Confirmações erradas acumuladas desde o último acerto ou bloqueio vencido */
  failedAttempts: number;
  /** Horário (ms) até quando o perfil fica bloqueado */
  lockedUntil?: number;
  /** Horários das mensagens do último minuto */
  recentMessages: number[];
  /** Horário (ms) da última mudança; ausente quando nunca mudou */
  updatedAt?: number;
  /** A última mudança já está no banco */
  synced: boolean;
  /** Horário (ms) da mudança que veio do arquivo; 0 sem arquivo confiável */
  restoredAt: number;
  /** Confirmações erradas e o que zerou a contagem desde a subida, para juntar com o que estiver no banco */
  attemptsSinceStart: number;
  clearedSinceStart?: 'confirmed' | 'expired' | 'unlocked';
}

const records = new Map<string, EmployeeRecord>();

/** Avisado quando tentativas ou bloqueios mudam (o RuntimeState grava no arquivo e no banco) */
let onChange: (() => void) | undefined;

export function setEmployeeControlOnChange(callback: (() => void) | undefined) {
  onChange = callback;
}

/** Tentativas e bloqueio salvos de um perfil */
export interface SavedEmployeeControl {
  tentativasErradas: number;
  bloqueadoAte?: number;
  /** Horário (ms) da última mudança: decide entre o arquivo e o banco. Ausente nos arquivos antigos */
  atualizadoEm?: number;
}

/** Marca a mudança. O horário sempre cresce, mesmo com duas mudanças no mesmo milissegundo */
function touch(record: EmployeeRecord) {
  record.updatedAt = Math.max(Date.now(), (record.updatedAt ?? 0) + 1);
  record.synced = false;
}

function clear(record: EmployeeRecord, reason: EmployeeRecord['clearedSinceStart']) {
  record.failedAttempts = 0;
  record.lockedUntil = undefined;
  record.attemptsSinceStart = 0;
  record.clearedSinceStart = reason;
}

function recordFor(employeeId: string): EmployeeRecord {
  let record = records.get(employeeId);
  if (!record) {
    record = { failedAttempts: 0, recentMessages: [], synced: true, restoredAt: 0, attemptsSinceStart: 0 };
    records.set(employeeId, record);
  }
  // Bloqueio vencido: as tentativas zeram
  if (record.lockedUntil !== undefined && Date.now() >= record.lockedUntil) {
    clear(record, 'expired');
    touch(record);
    onChange?.();
  }
  return record;
}

export function isLocked(employeeId: string): boolean {
  return recordFor(employeeId).lockedUntil !== undefined;
}

const lockoutEnd = () => Date.now() + env.BLOQUEIO_MINUTOS * 60 * 1000;

/** Soma uma confirmação errada; na 3ª, bloqueia por BLOQUEIO_MINUTOS. Devolve as tentativas restantes. */
export function recordFailedAttempt(employeeId: string): number {
  const record = recordFor(employeeId);
  record.failedAttempts += 1;
  record.attemptsSinceStart += 1;
  if (record.failedAttempts >= MAX_ATTEMPTS) record.lockedUntil = lockoutEnd();
  touch(record);
  onChange?.();
  return Math.max(0, MAX_ATTEMPTS - record.failedAttempts);
}

export function resetAttempts(employeeId: string) {
  const record = recordFor(employeeId);
  const hadAttempts = record.failedAttempts > 0;
  clear(record, 'confirmed');
  if (!hadAttempts) return;
  touch(record);
  onChange?.();
}

/** Libera o perfil (na demonstração, pela rota; no produto, pelo RH). Devolve se havia bloqueio. */
export function unlockEmployee(employeeId: string): boolean {
  const record = recordFor(employeeId);
  const wasLocked = record.lockedUntil !== undefined;
  clear(record, 'unlocked');
  touch(record);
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

/**
 * Esquece as tentativas cuja última mudança é anterior a uma data, menos os bloqueios ativos. Com isso elas saem também
 * do arquivo de estado, de onde voltariam para o banco num reinício. O limite por minuto continua contando.
 */
export function forgetExpiredAttempts(cutoff: Date) {
  let changed = false;
  for (const [employeeId, { updatedAt, lockedUntil, recentMessages }] of records) {
    if (updatedAt === undefined || updatedAt >= cutoff.getTime()) continue;
    if (lockedUntil !== undefined && Date.now() < lockedUntil) continue;
    records.set(employeeId, { failedAttempts: 0, recentMessages, synced: true, restoredAt: 0, attemptsSinceStart: 0 });
    changed = true;
  }
  if (changed) onChange?.();
}

/** Apaga todos os registros (usado nos testes) */
export function clearEmployeeControl() {
  records.clear();
  onChange?.();
}

/**
 * Tentativas e bloqueios vigentes, para salvar no arquivo. Perfis sem tentativa nem bloqueio ficam de fora, exceto, com
 * banco, quando a liberação ainda não chegou a ele: sem ela no arquivo, o bloqueio antigo do banco voltaria no reinício.
 */
export function exportEmployeeControl(keepUnsyncedClears = false): Record<string, SavedEmployeeControl> {
  const now = Date.now();
  const saved: Record<string, SavedEmployeeControl> = {};
  for (const [employeeId, { failedAttempts, lockedUntil, updatedAt, synced }] of records) {
    const locked = lockedUntil !== undefined && now < lockedUntil;
    if (locked) saved[employeeId] = { tentativasErradas: failedAttempts, bloqueadoAte: lockedUntil, atualizadoEm: updatedAt };
    else if (lockedUntil === undefined && failedAttempts > 0) {
      saved[employeeId] = { tentativasErradas: failedAttempts, atualizadoEm: updatedAt };
    } else if (keepUnsyncedClears && !synced) saved[employeeId] = { tentativasErradas: 0, atualizadoEm: updatedAt };
  }
  return saved;
}

/**
 * Restaura o que foi salvo; bloqueios já vencidos voltam com as tentativas zeradas. Com trusted false, um arquivo
 * anterior se perdeu e este só tem o que mudou depois: é somado ao que estiver no banco, em vez de valer sobre ele.
 */
export function restoreEmployeeControl(saved: Record<string, SavedEmployeeControl>, trusted = true) {
  const now = Date.now();
  for (const [employeeId, { tentativasErradas, bloqueadoAte, atualizadoEm }] of Object.entries(saved)) {
    const expired = bloqueadoAte !== undefined && now >= bloqueadoAte;
    const failedAttempts = expired ? 0 : tentativasErradas;
    records.set(employeeId, {
      failedAttempts,
      lockedUntil: expired ? undefined : bloqueadoAte,
      recentMessages: [],
      updatedAt: atualizadoEm ?? now,
      synced: false,
      restoredAt: trusted ? (atualizadoEm ?? 0) : 0,
      attemptsSinceStart: trusted ? 0 : failedAttempts,
      ...(!trusted && failedAttempts === 0 && { clearedSinceStart: 'confirmed' as const }),
    });
  }
}

/** Junta a situação que estava no banco com a da memória. Usada uma vez, no primeiro contato com o banco */
export function mergeEmployeeControl(rows: StoredIdentificationAttempts[]) {
  for (const row of rows) {
    const record = recordFor(row.employeeId);
    const storedAt = row.updatedAt.getTime();
    const changedSinceStart = record.attemptsSinceStart > 0 || record.clearedSinceStart !== undefined;

    // O arquivo já tinha esta mudança ou uma mais nova
    if (record.restoredAt >= storedAt) {
      if (record.restoredAt === storedAt && !changedSinceStart) record.synced = true;
      continue;
    }
    // Liberado depois da subida: vale sobre o banco
    if (record.clearedSinceStart !== 'unlocked') {
      const storedLock = row.lockedUntil?.getTime();
      const lockIsActive = storedLock !== undefined && storedLock > Date.now();
      const lockedSinceStart = record.attemptsSinceStart > 0 && record.lockedUntil !== undefined;
      if (lockIsActive) {
        record.failedAttempts = MAX_ATTEMPTS;
        record.lockedUntil = lockedSinceStart ? Math.max(storedLock, record.lockedUntil ?? 0) : storedLock;
      } else if (!lockedSinceStart && record.clearedSinceStart === undefined) {
        // As tentativas feitas antes de o banco responder somam com as que já estavam lá
        const storedAttempts = storedLock === undefined ? row.failedAttempts : 0;
        record.failedAttempts = storedAttempts + record.attemptsSinceStart;
        record.lockedUntil = record.failedAttempts >= MAX_ATTEMPTS ? lockoutEnd() : undefined;
      }
    }
    record.updatedAt = Math.max(storedAt, record.updatedAt ?? 0);
    if (changedSinceStart) touch(record);
    else {
      record.updatedAt = storedAt;
      record.synced = true;
    }
  }
  onChange?.();
}

/** Mudanças que ainda não estão no banco */
export function unsyncedAttempts(): StoredIdentificationAttempts[] {
  return [...records].flatMap(([employeeId, { failedAttempts, lockedUntil, updatedAt, synced }]) =>
    synced || updatedAt === undefined
      ? []
      : [
          {
            employeeId,
            failedAttempts,
            lockedUntil: lockedUntil === undefined ? null : new Date(lockedUntil),
            updatedAt: new Date(updatedAt),
          },
        ],
  );
}

/** Marca o que foi gravado; se mudou durante a gravação, continua pendente */
export function markAttemptsSynced(saved: StoredIdentificationAttempts[]) {
  for (const { employeeId, updatedAt } of saved) {
    const record = records.get(employeeId);
    if (record?.updatedAt === updatedAt.getTime()) record.synced = true;
  }
}
