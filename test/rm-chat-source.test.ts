import { afterEach, describe, expect, it } from 'vitest';
import {
  canQueryOwnData,
  findOwnBenefits,
  findOwnPayment,
  findOwnThirteenthSalary,
  findOwnVacation,
} from '../src/rm/chat-source.js';
import { MonitoredRmSource, setRmSource } from '../src/rm/monitored-source.js';
import type { EmployeeKey, RmSource, RmSourceKind } from '../src/rm/rm-source.js';
import { SimulatedRmSource } from '../src/rm/simulated-source.js';

// Trava dos dados reais: o chat só usa a fonte simulada. Este teste não pode ser afrouxado enquanto o painel não tiver login.

function useSource(kind: RmSourceKind) {
  const keys: EmployeeKey[] = [];
  const simulated = new SimulatedRmSource();
  const source: RmSource = {
    kind,
    findVacationPeriods: (key) => {
      keys.push(key);
      return simulated.findVacationPeriods(key);
    },
    findBenefits: (key) => {
      keys.push(key);
      return simulated.findBenefits(key);
    },
    findPayment: (key) => {
      keys.push(key);
      return simulated.findPayment(key);
    },
    findThirteenthSalary: (key) => {
      keys.push(key);
      return simulated.findThirteenthSalary(key);
    },
    checkAccess: () => simulated.checkAccess(),
    close: async () => {},
  };
  setRmSource(new MonitoredRmSource(source, { info: () => {}, warn: () => {} }));
  return keys;
}

afterEach(() => setRmSource(undefined));

it('só pode consultar com simulated e um perfil com chapa fictícia, e a conferência não consulta nada', () => {
  expect(canQueryOwnData('ana')).toBe(false);
  for (const [kind, allowed] of [['none', false], ['sqlserver', false], ['simulated', true]] as const) {
    const keys = useSource(kind);
    expect(canQueryOwnData('ana')).toBe(allowed);
    expect(canQueryOwnData('nao-cadastrado')).toBe(false);
    expect(keys).toEqual([]);
  }
});

describe.each([
  ['férias', findOwnVacation],
  ['benefícios', findOwnBenefits],
  ['pagamento e cadastro', findOwnPayment],
  ['13º', findOwnThirteenthSalary],
])('acesso do chat ao RM: %s', (_name, findOwn) => {
  it.each(['none', 'sqlserver'] as const)('com %s, não consulta nada', async (kind) => {
    const keys = useSource(kind);
    expect(await findOwn('ana')).toBeUndefined();
    expect(keys).toEqual([]);
  });

  it('sem fonte definida, não consulta nada', async () => {
    expect(await findOwn('ana')).toBeUndefined();
  });

  it.each([
    ['ana', '00101', 'ok'],
    ['bruno', '00102', 'ok'],
    ['carla', '00103', 'not-found'],
    ['diego', '00208', 'unavailable'],
  ])('com simulated, %s usa a chapa principal %s: %s', async (employeeId, employeeNumber, status) => {
    const keys = useSource('simulated');
    expect(await findOwn(employeeId)).toMatchObject({ status });
    expect(keys).toEqual([{ companyCode: 99, employeeNumber }]);
  });

  it('perfil sem chapa fictícia não consulta nada', async () => {
    const keys = useSource('simulated');
    expect(await findOwn('nao-cadastrado')).toBeUndefined();
    expect(keys).toEqual([]);
  });
});
