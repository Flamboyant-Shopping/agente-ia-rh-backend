import type { RegisteredEmployee } from '../domain/types.js';
import { env } from '../env.js';

// Quem confirmou os dados pelo RM, por conversa. Fica só na memória do processo: nome, chapa e nascimento nunca vão para o
// banco nem para o arquivo de estado. Depois de um reinício ou do prazo, a pessoa confirma de novo e a conversa continua.

export interface Identity {
  /** Identificador opaco da pessoa (security/identity.ts). O mesmo celular pode ser de duas pessoas */
  personId: string;
  employee: RegisteredEmployee;
  /** Coligada e chapa das consultas ao RM. Ausente com mais de um vínculo: não dá para saber de qual a pessoa fala */
  rmKey?: { companyCode: number; employeeNumber: string };
  /**
   * Última confirmação dos dados. Na etapa 7.7, os dados ligados ao salário (isSalaryLinked) vão exigir uma confirmação
   * feita há no máximo 30 minutos, mesmo dentro do prazo geral
   */
  verifiedAt: Date;
}

const identities = new Map<string, { identity: Identity; timer: NodeJS.Timeout }>();

const ttlMs = () => env.RM_VERIFICATION_TTL_HOURS * 60 * 60 * 1000;

export function saveIdentity(sessionId: string, identity: Identity) {
  forgetIdentity(sessionId);
  // Sai da memória no prazo, mesmo sem outra mensagem. O temporizador não segura o processo no encerramento
  const timer = setTimeout(() => identities.delete(sessionId), ttlMs());
  timer.unref();
  identities.set(sessionId, { identity, timer });
}

/** Undefined sem confirmação ou com ela vencida */
export function identityOf(sessionId: string): Identity | undefined {
  const identity = identities.get(sessionId)?.identity;
  return identity && Date.now() - identity.verifiedAt.getTime() < ttlMs() ? identity : undefined;
}

export function forgetIdentity(sessionId: string) {
  clearTimeout(identities.get(sessionId)?.timer);
  identities.delete(sessionId);
}

/** Apaga todas (usado nos testes, como um reinício) */
export function clearIdentities() {
  for (const { timer } of identities.values()) clearTimeout(timer);
  identities.clear();
}
