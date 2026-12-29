import type {
  EmployeeKey,
  RmSource,
  RmUnavailableReason,
  VacationCalculationStatus,
  VacationPeriod,
} from './rm-source.js';

// Regras do comando rm:check. Usa a mesma fonte da API, com as mesmas travas.

const USAGE = 'Uso: rm:check, sem nada, ou rm:check COLIGADA CHAPA (a chapa com os zeros à esquerda).';

const REASON_TEXT: Record<RmUnavailableReason, string> = {
  'not-configured': 'a fonte do RM está desligada (RM_SOURCE=none).',
  'connection-failed':
    'não foi possível conectar. Confira o endereço, a porta, a rede e o certificado (RM_DB_ENCRYPT e RM_DB_TRUST_SERVER_CERTIFICATE).',
  'login-failed': 'o banco recusou o acesso. Confira o usuário, a senha e o nome do banco.',
  timeout: 'o tempo máximo (RM_TIMEOUT_MS) acabou.',
  'can-write': 'o usuário pode gravar no banco.',
  'access-check-failed':
    'não foi possível conferir se o usuário só lê, e por isso nada é consultado. Confira se ele pode ler as tabelas usadas.',
  'query-failed': 'o banco recusou a consulta. Confira se o usuário pode ler as tabelas usadas.',
  'unexpected-format': 'a resposta veio em um formato inesperado.',
};

const STATUS_TEXT: Record<VacationCalculationStatus, string> = {
  ok: 'calculado',
  'stale-payroll-period': 'não calculado: competência da folha atrasada',
  'non-standard-period': 'não calculado: período fora do padrão de 12 meses',
  'unsupported-status': 'não calculado: situação de férias ainda não testada',
  'absences-to-review': 'não calculado: faltas a conferir',
};

const formatDate = (date: string) => date.split('-').reverse().join('/');

/** Null nunca aparece como zero */
const formatDays = (days: number | null) =>
  days === null ? 'não calculado' : String(Number(days.toFixed(2))).replace('.', ',');

function formatPeriod(period: VacationPeriod): string[] {
  return [
    `Período de ${formatDate(period.startDate)} a ${formatDate(period.endDate)} (${period.isComplete ? 'completo' : 'em andamento'})`,
    `  Situação do cálculo: ${STATUS_TEXT[period.calculationStatus]}`,
    `  Data de referência: ${formatDate(period.referenceDate)}`,
    `  Dias acumulados: ${formatDays(period.accruedDays)}`,
    `  Saldo: ${formatDays(period.balanceDays)}`,
    `  Dias a marcar: ${formatDays(period.daysToSchedule)}`,
    `  Dias usados: ${formatDays(period.usedDays)}`,
    `  Dias marcados: ${formatDays(period.scheduledDays)}`,
    `  Dias pedidos, ainda não aprovados: ${formatDays(period.requestedDays)}`,
  ];
}

/** undefined sem argumentos; 'invalid' fora do formato */
function parseKey(args: readonly string[]): EmployeeKey | undefined | 'invalid' {
  if (args.length === 0) return undefined;
  const [company = '', employeeNumber = ''] = args;
  const isValid = args.length === 2 && /^\d{1,9}$/.test(company) && /^\S{1,16}$/.test(employeeNumber);
  return isValid ? { companyCode: Number(company), employeeNumber } : 'invalid';
}

/** Devolve o código de saída: 0 deu certo, 1 falhou ou o usuário pode gravar */
export async function runRmCheck(
  args: readonly string[],
  source: RmSource,
  print: (line: string) => void,
): Promise<number> {
  const key = parseKey(args);
  if (key === 'invalid') {
    print(USAGE);
    return 1;
  }
  if (source.kind === 'none') {
    print('A fonte do RM está desligada (RM_SOURCE=none): não há conexão para testar.');
    return 1;
  }

  const access = await source.checkAccess();
  if (access.status === 'unavailable') {
    print(`FALHA: ${REASON_TEXT[access.reason]}`);
    return 1;
  }
  if (access.status === 'no-connection') {
    print('Fonte simulada (RM_SOURCE=simulated): pessoas fictícias, sem conexão com o RM.');
  } else {
    print('Conexão com o RM: ok');
    print(`Banco conectado: ${access.databaseName}`);
    if (access.status === 'can-write') {
      print('ATENÇÃO: o usuário PODE GRAVAR no banco. Nada será consultado até ele ter só leitura.');
      return 1;
    }
    print('Usuário: só lê');
  }
  if (!key) return 0;

  const result = await source.findVacationPeriods(key);
  if (result.status === 'unavailable') {
    print(`FALHA na consulta de férias: ${REASON_TEXT[result.reason]}`);
    return 1;
  }
  if (result.status === 'not-found') {
    print('Férias: nenhum período encontrado.');
    return 0;
  }
  for (const period of result.data) {
    print('');
    for (const line of formatPeriod(period)) print(line);
  }
  return 0;
}
