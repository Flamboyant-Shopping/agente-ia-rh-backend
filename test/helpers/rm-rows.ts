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

/** Cadastro de mensalista com a folha de novembro de 2026: a única linha da consulta de pagamento */
export const paymentRow = (changes: Record<string, unknown> = {}) => ({
  DATA_ADMISSAO: sqlDate('2021-12-01'),
  SALARIO: 2134.5,
  CODTIPO: 'N',
  CODRECEBIMENTO: 'M',
  BANCO: 'Banco Fictício de Teste',
  ANOCOMP: 2026,
  MESCOMP: 11,
  DATA_PAGAMENTO: sqlDate('2026-11-30'),
  PROVENTOS: 2347.95,
  DESCONTOS: 274.65,
  LIQUIDO: 2073.3,
  INSS: 187,
  IRRF: 0,
  BASEFGTS: 2134.5,
  ...changes,
});

/** 1ª parcela do 13º de 2026: uma linha por folha */
export const firstInstallmentRow = (changes: Record<string, unknown> = {}) => ({
  ANOCOMP: 2026,
  MESCOMP: 11,
  DATA_PAGAMENTO: sqlDate('2026-11-19'),
  TEM_PRIMEIRA: 1,
  TEM_SEGUNDA: 0,
  PROVENTOS: 1444,
  DESCONTOS: 0,
  LIQUIDO: 1444,
  ...changes,
});

/** 2ª parcela do 13º de 2026 */
export const secondInstallmentRow = (changes: Record<string, unknown> = {}) => ({
  ANOCOMP: 2026,
  MESCOMP: 12,
  DATA_PAGAMENTO: sqlDate('2026-12-18'),
  TEM_PRIMEIRA: 0,
  TEM_SEGUNDA: 1,
  PROVENTOS: 2888,
  DESCONTOS: 1679.61,
  LIQUIDO: 1208.39,
  ...changes,
});

/** Vínculos com o celular: a única linha da consulta */
export const registrationRow = (count: unknown = 1) => ({ QTD_VINCULOS: count });

/** Vínculo de uma pessoa fictícia que confirmou os dados */
export const employmentLinkRow = (changes: Record<string, unknown> = {}) => ({
  CODCOLIGADA: 99,
  CHAPA: '00101',
  CODPESSOA: 9001,
  NOME: 'PESSOA FICTICIA DE TESTE',
  CODTIPO: 'N',
  CARGO: 'ANALISTA DE TESTE',
  SECAO: 'SECAO FICTICIA',
  COLIGADA: 'EMPRESA FICTICIA',
  ...changes,
});

/** Conferência de acesso com todas as respostas negativas, menos a trocada */
export const accessRows = (changedIndex?: number, result: unknown = 1) =>
  Array.from({ length: ACCESS_CHECK_ROWS }, (_, index) => ({
    DATABASE_NAME: 'BANCO_FICTICIO',
    CHECK_KIND: index < 4 ? 'role' : 'permission',
    RESULT: index === changedIndex ? result : 0,
  }));
