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
