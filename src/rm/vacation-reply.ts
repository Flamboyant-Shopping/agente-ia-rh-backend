import { messages } from '../pipeline/messages.js';
import type { RmResult, VacationPeriod } from './rm-source.js';

// Monta a resposta sobre as próprias férias, só com os textos fixos de messages.ts

const texts = messages.vacation;

/** YYYY-MM-DD para DD/MM/AAAA, sem passar por Date: o dia não muda com o fuso */
export const formatDate = (day: string) => day.split('-').reverse().join('/');
/** "0 dias", "1 dia", "1,5 dia", "2 dias": em português, o plural começa em 2 */
function formatDays(days: number): string {
  const rounded = Math.round(days * 100) / 100;
  return `${rounded.toLocaleString('pt-BR')} ${rounded > 0 && rounded < 2 ? 'dia' : 'dias'}`;
}

const isCalculated = ({ calculationStatus }: VacationPeriod) => calculationStatus === 'ok';

function describePeriod(period: VacationPeriod): string {
  const { startDate, endDate, isComplete, referenceDate, accruedDays, daysToSchedule } = period;
  // Sem número nenhum, nem as datas: elas também podem sugerir faltas
  if (!isCalculated(period) || accruedDays === null || daysToSchedule === null) return texts.notCalculated;
  const optionalLine = (line: (days: string) => string, days: number) => (days === 0 ? [] : [line(formatDays(days))]);
  return [
    texts.period(formatDate(startDate), formatDate(endDate), isComplete),
    // As duas aparecem mesmo com zero
    isComplete
      ? texts.daysToSchedule(formatDays(daysToSchedule))
      : texts.accruedDays(formatDate(referenceDate), formatDays(accruedDays)),
    ...optionalLine(texts.scheduledDays, period.scheduledDays),
    ...optionalLine(texts.usedDays, period.usedDays),
    ...optionalLine(texts.requestedDays, period.requestedDays),
  ].join('\n');
}

/** Todos completos, e a folha já passou do fim do último */
function isNextPeriodMissing(periods: VacationPeriod[]): boolean {
  const last = periods.at(-1);
  if (!last || !isCalculated(last)) return false;
  return periods.every(({ isComplete }) => isComplete) && last.referenceDate > last.endDate;
}

export interface VacationReply {
  text: string;
  /** Tem ao menos um período calculado */
  hasData: boolean;
}

/** Sem o nome quando a resposta vai no mesmo balão da confirmação, que já chama a pessoa por ele */
export function toVacationReply(result: RmResult<VacationPeriod[]>, name?: string): VacationReply {
  if (result.status === 'unavailable') return { text: texts.unavailable, hasData: false };
  if (result.status === 'not-found' || result.data.length === 0) return { text: texts.notFound, hasData: false };
  const periods = result.data;
  const hasData = periods.some(isCalculated);
  const blocks = [
    ...(hasData ? [texts.opening(name)] : []),
    ...periods.map(describePeriod),
    ...(isNextPeriodMissing(periods) ? [texts.nextPeriodMissing] : []),
    hasData ? texts.closing : texts.closingWithoutData,
  ];
  return { text: blocks.join('\n\n'), hasData };
}
