import { describe, expect, it } from 'vitest';
import type { RmResult, VacationPeriod } from '../src/rm/rm-source.js';
import { SIMULATED_REGISTRATIONS } from '../src/rm/simulated-source.js';
import { toVacationReply } from '../src/rm/vacation-reply.js';

const CLOSING =
  'Para marcar, alterar ou confirmar datas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.';
const CLOSING_WITHOUT_DATA = 'Para confirmar, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.';
const NOT_CALCULATED = 'Não consegui calcular este período com segurança. O Departamento Pessoal confirma para você.';
const NEXT_MISSING = 'O período seguinte ainda não aparece no sistema.';

const simulated = (employeeNumber: string) =>
  toVacationReply(SIMULATED_REGISTRATIONS.find((entry) => entry.employeeNumber === employeeNumber)!.vacation, 'Ana');

const period = (changes: Partial<VacationPeriod> = {}): VacationPeriod => ({
  startDate: '2025-12-01',
  endDate: '2026-11-30',
  isComplete: true,
  referenceDate: '2026-11-30',
  calculationStatus: 'ok',
  accruedDays: 30,
  balanceDays: 25,
  daysToSchedule: 20,
  usedDays: 5,
  scheduledDays: 5,
  requestedDays: 5,
  ...changes,
});
const ok = (...data: VacationPeriod[]): RmResult<VacationPeriod[]> => ({ status: 'ok', data });
const notCalculated = { calculationStatus: 'absences-to-review', accruedDays: null, balanceDays: null, daysToSchedule: null } as const;

describe('texto da resposta de férias', () => {
  it('período completo, com todas as linhas', () => {
    expect(toVacationReply(ok(period()), 'Ana')).toEqual({
      hasData: true,
      text: [
        'Ana, estas são as suas férias:',
        '',
        'Período de 01/12/2025 a 30/11/2026 (completo)',
        '- Para marcar: 20 dias',
        '- Já marcados: 5 dias',
        '- Já usados ou pagos: 5 dias',
        '- Pedidos ainda não aprovados: 5 dias',
        '',
        CLOSING,
      ].join('\n'),
    });
  });

  it('sem o nome, a abertura começa com maiúscula', () => {
    expect(toVacationReply(ok(period())).text.startsWith('Estas são as suas férias:\n\nPeríodo de ')).toBe(true);
  });

  it('dois períodos na mesma resposta; o que está em andamento não fala em marcar', () => {
    expect(simulated('00102').text).toBe(
      [
        'Ana, estas são as suas férias:',
        '',
        'Período de 01/08/2025 a 31/07/2026 (completo)',
        '- Para marcar: 30 dias',
        '',
        'Período de 01/08/2026 a 31/07/2027 (em andamento)',
        '- Acumulados até 30/11/2026: 10 dias',
        '',
        CLOSING,
      ].join('\n'),
    );
  });

  it('omite as linhas com zero, menos a de dias para marcar e a de acumulados', () => {
    expect(simulated('00201').text).toContain('(completo)\n- Para marcar: 0 dias\n- Já marcados: 30 dias\n\n');
    expect(simulated('00202').text).toContain('(completo)\n- Para marcar: 0 dias\n- Já usados ou pagos: 30 dias\n\n');
    expect(simulated('00203').text).toContain('(completo)\n- Para marcar: 30 dias\n- Pedidos ainda não aprovados: 15 dias\n\n');
    const started = period({ isComplete: false, accruedDays: 0, scheduledDays: 0, usedDays: 0, requestedDays: 0 });
    expect(toVacationReply(ok(started)).text).toContain('(em andamento)\n- Acumulados até 30/11/2026: 0 dias\n\n');
  });

  it.each([
    [0, '0 dias'],
    [0.5, '0,5 dia'],
    [1, '1 dia'],
    [1.5, '1,5 dia'],
    [2, '2 dias'],
    [7.5, '7,5 dias'],
  ])('%s: "%s"', (days, expected) => {
    expect(toVacationReply(ok(period({ daysToSchedule: days }))).text).toContain(`- Para marcar: ${expected}\n`);
  });

  it('a unidade vale para todas as linhas', () => {
    const one = { scheduledDays: 1, usedDays: 1, requestedDays: 1 };
    const { text } = toVacationReply(ok(period(one), period({ isComplete: false, accruedDays: 7.5 })));
    expect(text).toContain('- Já marcados: 1 dia\n- Já usados ou pagos: 1 dia\n- Pedidos ainda não aprovados: 1 dia\n');
    expect(text).toContain('- Acumulados até 30/11/2026: 7,5 dias\n');
  });

  it.each(['00204', '00205', '00206', '00207'])('período não calculado (chapa %s): sem número, data nem motivo', (number) => {
    const reply = simulated(number);
    expect(reply).toEqual({ text: `${NOT_CALCULATED}\n\n${CLOSING_WITHOUT_DATA}`, hasData: false });
    expect(reply.text).not.toMatch(/\d|falta/);
  });

  it('um período não calculado não esconde o outro, e os números que ele tem não aparecem', () => {
    const { text, hasData } = toVacationReply(
      ok(period({ ...notCalculated, usedDays: 13 }), period({ isComplete: false })),
      'Ana',
    );
    expect(hasData).toBe(true);
    expect(text.startsWith(`Ana, estas são as suas férias:\n\n${NOT_CALCULATED}\n\nPeríodo de `)).toBe(true);
    expect(text).not.toContain('13');
    expect(text.endsWith(CLOSING)).toBe(true);
  });

  it('avisa que o período seguinte não aparece só com todos completos e a folha depois do fim do último', () => {
    const missing = toVacationReply(ok(period({ referenceDate: '2026-12-31' }))).text;
    expect(missing.endsWith(`\n\n${NEXT_MISSING}\n\n${CLOSING}`)).toBe(true);
    const others = [
      ok(period()),
      ok(period({ referenceDate: '2026-12-31' }), period({ isComplete: false, startDate: '2026-12-01', endDate: '2027-11-30' })),
      ok(period({ referenceDate: '2026-12-31', ...notCalculated })),
    ];
    for (const result of others) expect(toVacationReply(result).text).not.toContain(NEXT_MISSING);
  });

  it('não encontrado e indisponível', () => {
    for (const reply of [simulated('00103'), toVacationReply(ok())]) {
      expect(reply).toEqual({
        text: `Não encontrei nenhum período de férias para mostrar a você. ${CLOSING_WITHOUT_DATA}`,
        hasData: false,
      });
    }
    const unavailable = simulated('00208');
    expect(unavailable.hasData).toBe(false);
    expect(unavailable.text).toContain('Não consegui consultar');
    expect(unavailable.text).toContain('alguns minutos');
    expect(unavailable.text).toContain('"atendente"');
  });
});
