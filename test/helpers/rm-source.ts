import type { EmployeeKey, RmSource, RmSourceKind } from '../../src/rm/rm-source.js';
import { SimulatedRmSource } from '../../src/rm/simulated-source.js';

/**
 * Os dados simulados com o tipo de fonte pedido. Avisa cada consulta aos dados da pessoa, com a coligada e a chapa usadas; as
 * da identificação não contam
 */
export function observedRmSource(
  kind: RmSourceKind,
  onDataQuery: (key: EmployeeKey) => void,
  source: RmSource = new SimulatedRmSource(),
): RmSource {
  const observed =
    <T>(find: (key: EmployeeKey) => Promise<T>) =>
    (key: EmployeeKey) => {
      onDataQuery(key);
      return find(key);
    };
  return {
    kind,
    findRegistration: (phone) => source.findRegistration(phone),
    findEmploymentLinks: (identity) => source.findEmploymentLinks(identity),
    findVacationPeriods: observed((key) => source.findVacationPeriods(key)),
    findBenefits: observed((key) => source.findBenefits(key)),
    findPayment: observed((key) => source.findPayment(key)),
    findThirteenthSalary: observed((key) => source.findThirteenthSalary(key)),
    checkAccess: () => source.checkAccess(),
    close: async () => {},
  };
}
