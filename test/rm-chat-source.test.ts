import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canQueryOwnData,
  findEmploymentLinks,
  findOwnBenefits,
  findOwnPayment,
  findOwnThirteenthSalary,
  findOwnVacation,
  findRegistration,
} from '../src/rm/chat-source.js';
import { MonitoredRmSource, setRmSource } from '../src/rm/monitored-source.js';
import type { EmployeeKey, RmSourceKind } from '../src/rm/rm-source.js';
import { SimulatedRmSource } from '../src/rm/simulated-source.js';
import { observedRmSource } from './helpers/rm-source.js';

// Trava dos dados reais: o chat só usa a fonte simulada. Este teste não pode ser afrouxado enquanto o painel não tiver login.

const ANA_KEY: EmployeeKey = { companyCode: 99, employeeNumber: '00101' };
const ANA_PHONE = { areaCode: '62', lastDigits: '00000001' };
const ANA_IDENTITY = { ...ANA_PHONE, birthDate: '1992-02-14', cpfPrefix: '381' };

function useSource(kind: RmSourceKind) {
  const keys: EmployeeKey[] = [];
  const simulated = new SimulatedRmSource();
  const identification = [vi.spyOn(simulated, 'findRegistration'), vi.spyOn(simulated, 'findEmploymentLinks')] as const;
  const source = observedRmSource(kind, (key) => void keys.push(key), simulated);
  setRmSource(new MonitoredRmSource(source, { info: () => {}, warn: () => {} }));
  return { keys, identification };
}

afterEach(() => setRmSource(undefined));

it('só pode consultar com simulated, e a conferência não consulta nada', () => {
  expect(canQueryOwnData()).toBe(false);
  for (const [kind, allowed] of [['none', false], ['sqlserver', false], ['simulated', true]] as const) {
    const { keys, identification } = useSource(kind);
    expect(canQueryOwnData()).toBe(allowed);
    expect(keys).toEqual([]);
    for (const query of identification) expect(query).not.toHaveBeenCalled();
  }
});

describe('identificação', () => {
  it.each(['none', 'sqlserver'] as const)('com %s, não consulta nada', async (kind) => {
    const { identification } = useSource(kind);
    expect(await findRegistration(ANA_PHONE)).toBeUndefined();
    expect(await findEmploymentLinks(ANA_IDENTITY)).toBeUndefined();
    for (const query of identification) expect(query).not.toHaveBeenCalled();
  });

  it('com simulated, consulta o celular e os dados da confirmação', async () => {
    useSource('simulated');
    expect(await findRegistration(ANA_PHONE)).toEqual({ status: 'ok', data: 1 });
    expect(await findEmploymentLinks(ANA_IDENTITY)).toMatchObject({ status: 'ok', data: [ANA_KEY] });
    expect(await findEmploymentLinks({ ...ANA_IDENTITY, cpfPrefix: '999' })).toEqual({ status: 'not-found' });
  });
});

describe.each([
  ['férias', findOwnVacation],
  ['benefícios', findOwnBenefits],
  ['pagamento e cadastro', findOwnPayment],
  ['13º', findOwnThirteenthSalary],
])('acesso do chat ao RM: %s', (_name, findOwn) => {
  it.each(['none', 'sqlserver'] as const)('com %s, não consulta nada', async (kind) => {
    const { keys } = useSource(kind);
    expect(await findOwn(ANA_KEY)).toBeUndefined();
    expect(keys).toEqual([]);
  });

  it('sem fonte definida, não consulta nada', async () => {
    expect(await findOwn(ANA_KEY)).toBeUndefined();
  });

  it.each([
    ['00101', 'ok'],
    ['00102', 'ok'],
    ['00103', 'not-found'],
    ['00208', 'unavailable'],
  ])('com simulated, usa a coligada e a chapa recebidas, %s: %s', async (employeeNumber, status) => {
    const { keys } = useSource('simulated');
    expect(await findOwn({ companyCode: 99, employeeNumber })).toMatchObject({ status });
    expect(keys).toEqual([{ companyCode: 99, employeeNumber }]);
  });

  it('sem coligada e chapa da identificação, não consulta nada', async () => {
    const { keys } = useSource('simulated');
    expect(await findOwn(undefined)).toBeUndefined();
    expect(keys).toEqual([]);
  });
});
