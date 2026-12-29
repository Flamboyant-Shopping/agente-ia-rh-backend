import { currentRmSource } from './monitored-source.js';
import type { RmResult, VacationPeriod } from './rm-source.js';
import { simulatedEmployeeKey } from './simulated-source.js';

/**
 * Único acesso do chat ao RM, com a trava dos dados reais: só a fonte simulada responde. O painel ainda não tem login, e
 * qualquer pessoa que o abra escolhe o perfil: dado real não pode chegar ao chat. Não libere sqlserver aqui antes disso.
 *
 * Undefined: o chat não pode usar a fonte, nada foi consultado e a mensagem segue como se o RM não existisse.
 */
export async function findOwnVacation(employeeId: string): Promise<RmResult<VacationPeriod[]> | undefined> {
  const source = currentRmSource();
  if (source?.kind !== 'simulated') return undefined;
  const key = simulatedEmployeeKey(employeeId);
  return key && source.findVacationPeriods(key);
}
