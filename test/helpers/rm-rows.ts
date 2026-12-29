import { ACCESS_CHECK_ROWS } from '../../src/rm/query-catalog.js';

// Linhas fictícias no formato em que o driver do SQL Server as devolve

/** DATE do SQL Server: meia-noite em UTC */
export const sqlDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

export const vacationRow = (changes: Record<string, unknown> = {}) => ({
  INICIO_PERIODO: sqlDate('2025-12-01'),
  FIM_PERIODO: sqlDate('2026-11-30'),
  PERIODO_COMPLETO: 1,
  DATA_REFERENCIA: sqlDate('2026-11-30'),
  SITUACAO_CALCULO: 'OK',
  DIAS_ACUMULADOS: 30,
  SALDO: 20,
  DIAS_A_MARCAR: 5,
  DIAS_USADOS: 10,
  DIAS_MARCADOS: 15,
  DIAS_PEDIDOS: 0,
  ...changes,
});

/** Um lançamento da folha de novembro de 2026: por padrão, o vale alimentação */
export const benefitRow = (changes: Record<string, unknown> = {}) => ({
  CODEVENTO: '0277',
  DESCRICAO: 'EVENTO FICTICIO',
  PROVDESCBASE: 'P',
  ANOCOMP: 2026,
  MESCOMP: 11,
  DATA_PAGAMENTO: sqlDate('2026-11-30'),
  VALOR: 855.4,
  ...changes,
});

/** Conferência de acesso com todas as respostas negativas, menos a trocada */
export const accessRows = (changedIndex?: number, result: unknown = 1) =>
  Array.from({ length: ACCESS_CHECK_ROWS }, (_, index) => ({
    DATABASE_NAME: 'BANCO_FICTICIO',
    CHECK_KIND: index < 4 ? 'role' : 'permission',
    RESULT: index === changedIndex ? result : 0,
  }));
