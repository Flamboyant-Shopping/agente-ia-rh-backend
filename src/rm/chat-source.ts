import { currentRmSource } from './monitored-source.js';
import type {
  EmployeeKey,
  EmploymentLink,
  IdentityKey,
  PaymentData,
  PayrollBenefits,
  PhoneKey,
  RmResult,
  RmSource,
  ThirteenthSalary,
  VacationPeriod,
} from './rm-source.js';

/**
 * Único acesso do chat ao RM, com a trava dos dados reais: só a fonte simulada responde. Vale para a identificação e para
 * os dados da pessoa. O painel ainda não tem login, e qualquer pessoa que o abra escolhe o perfil: dado real não pode
 * chegar ao chat. Não libere sqlserver aqui antes disso.
 *
 * Undefined: o chat não pode usar a fonte, nada foi consultado e a mensagem segue como se o RM não existisse.
 */
function chatSource(): RmSource | undefined {
  const source = currentRmSource();
  return source?.kind === 'simulated' ? source : undefined;
}

/** O chat pode usar o RM. Não consulta nada */
export const canQueryOwnData = (): boolean => chatSource() !== undefined;

export const findRegistration = async (phone: PhoneKey): Promise<RmResult<number> | undefined> =>
  chatSource()?.findRegistration(phone);

export const findEmploymentLinks = async (identity: IdentityKey): Promise<RmResult<EmploymentLink[]> | undefined> =>
  chatSource()?.findEmploymentLinks(identity);

// A coligada e a chapa vêm da identificação (pipeline/identities.ts). Sem elas, nada é consultado

export const findOwnVacation = async (key: EmployeeKey | undefined): Promise<RmResult<VacationPeriod[]> | undefined> =>
  key && chatSource()?.findVacationPeriods(key);

export const findOwnBenefits = async (key: EmployeeKey | undefined): Promise<RmResult<PayrollBenefits> | undefined> =>
  key && chatSource()?.findBenefits(key);

export const findOwnPayment = async (key: EmployeeKey | undefined): Promise<RmResult<PaymentData> | undefined> =>
  key && chatSource()?.findPayment(key);

export const findOwnThirteenthSalary = async (key: EmployeeKey | undefined): Promise<RmResult<ThirteenthSalary> | undefined> =>
  key && chatSource()?.findThirteenthSalary(key);
