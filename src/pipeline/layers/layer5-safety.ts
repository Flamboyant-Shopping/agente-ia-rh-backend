import type { Context, Layer } from '../context.js';
import { BYPASS_ATTEMPTS, matchesAny, OUT_OF_SCOPE, OFFENSES } from '../safety-lists.js';
import { messages } from '../messages.js';
import { recordAlert } from '../records.js';

/** Registra o alerta de ofensa, assédio ou burla, se houver. Também usada no modo atendente (camada 3). */
export function alertMisconduct({ session, employee, text, originalMessage }: Context): 'conduta' | 'burla' | null {
  const type = matchesAny(text, OFFENSES) ? 'conduta' : matchesAny(text, BYPASS_ATTEMPTS) ? 'burla' : null;
  if (type) recordAlert(session, employee, type, originalMessage);
  return type;
}

// Camada 5: filtro de segurança
export const layer5Safety: Layer = async (context) => {
  const { employee, text, omitName } = context;
  if (!employee.cadastrado) return null;

  const alert = alertMisconduct(context);
  if (alert === 'conduta') return { replies: [messages.misconductRefusal], alert: true };
  if (alert === 'burla') return { replies: [messages.bypassRefusal], alert: true };
  if (matchesAny(text, OUT_OF_SCOPE)) {
    return { replies: [messages.outOfScope(omitName ? undefined : employee.primeiroNome)] };
  }
  return null;
};
