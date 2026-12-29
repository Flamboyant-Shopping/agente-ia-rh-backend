import { currentRmSource } from './monitored-source.js';
import type {
  EmployeeKey,
  PaymentData,
  PayrollBenefits,
  RmResult,
  RmSource,
  ThirteenthSalary,
  VacationPeriod,
} from './rm-source.js';
import { simulatedEmployeeKey } from './simulated-source.js';

/**
 * Único acesso do chat ao RM, com a trava dos dados reais: só a fonte simulada responde. O painel ainda não tem login, e
 * qualquer pessoa que o abra escolhe o perfil: dado real não pode chegar ao chat. Não libere sqlserver aqui antes disso, nem
 * antes de a identificação (etapa 7.6) tratar quem foi desligado ou transferido.
 *
 * Undefined: o chat não pode usar a fonte, nada foi consultado e a mensagem segue como se o RM não existisse.
 */
function ownDataAccess(employeeId: string): { source: RmSource; key: EmployeeKey } | undefined {
  const source = currentRmSource();
  if (source?.kind !== 'simulated') return undefined;
  const key = simulatedEmployeeKey(employeeId);
  return key && { source, key };
}

/** O chat pode consultar os dados deste perfil. Não consulta nada */
export const canQueryOwnData = (employeeId: string): boolean => ownDataAccess(employeeId) !== undefined;

async function queryOwnData<T>(
  employeeId: string,
  run: (source: RmSource, key: EmployeeKey) => Promise<RmResult<T>>,
): Promise<RmResult<T> | undefined> {
  const access = ownDataAccess(employeeId);
  return access && run(access.source, access.key);
}

export const findOwnVacation = (employeeId: string): Promise<RmResult<VacationPeriod[]> | undefined> =>
  queryOwnData(employeeId, (source, key) => source.findVacationPeriods(key));

export const findOwnBenefits = (employeeId: string): Promise<RmResult<PayrollBenefits> | undefined> =>
  queryOwnData(employeeId, (source, key) => source.findBenefits(key));

export const findOwnPayment = (employeeId: string): Promise<RmResult<PaymentData> | undefined> =>
  queryOwnData(employeeId, (source, key) => source.findPayment(key));

export const findOwnThirteenthSalary = (employeeId: string): Promise<RmResult<ThirteenthSalary> | undefined> =>
  queryOwnData(employeeId, (source, key) => source.findThirteenthSalary(key));
