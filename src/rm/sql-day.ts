import { z } from 'zod';

const DAY_MS = 24 * 60 * 60_000;

/**
 * DATE do SQL Server para YYYY-MM-DD. O driver a devolve como meia-noite em UTC (useUTC, em rm-connection.ts): o dia sai em
 * UTC, nunca no fuso do servidor. Outra hora quer dizer que o driver mudou, e o dia poderia sair errado: melhor recusar
 */
export const sqlDay = z
  .date()
  .refine((value) => value.getTime() % DAY_MS === 0)
  .transform((value) => value.toISOString().slice(0, 10));

/** DD/MM/AAAA para YYYY-MM-DD; undefined fora do formato ou se o dia não existe (31/02) */
export function isoDay(date: string): string | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
  if (!match) return undefined;
  const [, day, month, year] = match;
  const iso = `${year}-${month}-${day}`;
  const time = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(iso) ? iso : undefined;
}
