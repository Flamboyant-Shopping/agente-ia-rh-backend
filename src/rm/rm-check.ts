import { formatMoney } from './benefit-reply.js';
import { parsePhone } from './phone.js';
import type {
  EmployeeKey,
  EmploymentLink,
  IdentityKey,
  PaymentData,
  PayrollBenefits,
  RmDataSubject,
  RmResult,
  RmSource,
  RmUnavailableReason,
  ThirteenthInstallment,
  ThirteenthSalary,
  VacationCalculationStatus,
  VacationPeriod,
} from './rm-source.js';
import { isoDay } from './sql-day.js';
import { formatDate } from './vacation-reply.js';

// Regras do comando rm:check. Usa a mesma fonte da API, com as mesmas travas.

const USAGE =
  'Uso: rm:check, sem nada; rm:check COLIGADA CHAPA [vacation|benefits|payment|thirteenth-salary] (a chapa com os zeros à esquerda; sem o assunto, férias); ou rm:check identity, que pergunta os dados.';

const SUBJECT_TEXT: Record<RmDataSubject, string> = {
  vacation: 'férias',
  benefits: 'benefícios',
  payment: 'pagamento e cadastro',
  'thirteenth-salary': '13º',
};
const isSubject = (value: string): value is RmDataSubject => Object.keys(SUBJECT_TEXT).includes(value);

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

/** Sem lançamento nunca aparece como zero */
const formatAmount = (amount: number | null) => (amount === null ? 'sem lançamento' : formatMoney(amount));

function formatBenefits(benefits: PayrollBenefits): string[] {
  const payroll = `Folha de ${String(benefits.payrollMonth).padStart(2, '0')}/${benefits.payrollYear}`;
  if (benefits.payrollStatus === 'stale') return [`${payroll}: antiga demais, os valores não são mostrados.`];
  return [
    payroll,
    `  Data de pagamento: ${formatDate(benefits.paymentDate)}`,
    `  Vale alimentação (mercado): ${formatAmount(benefits.foodAllowance)}`,
    `  Vale refeição (restaurante): ${formatAmount(benefits.mealAllowance)}`,
    `  Vale transporte entregue: ${formatAmount(benefits.transportAllowance)}`,
    `  Desconto do vale transporte: ${formatAmount(benefits.transportDeduction)}`,
    `  Odontológico do titular: ${formatAmount(benefits.dentalPlanOwn)}`,
    `  Odontológico de dependentes: ${formatAmount(benefits.dentalPlanDependents)}`,
    `  Assiduidade: ${formatAmount(benefits.attendanceBonus?.amount ?? null)}`,
    `  Seguro de vida: ${benefits.hasLifeInsurance ? 'consta' : 'não consta'}`,
  ];
}

/** Valor que o chat não mostraria, por falta do dado ou por estar fora da regra. Nunca aparece como zero */
const formatSafeAmount = (value: { amount: number } | null) =>
  value === null ? 'não mostrado, ausente ou fora da regra' : formatMoney(value.amount);

function formatPaymentPayroll(payroll: PaymentData['payroll']): string[] {
  if (!payroll) return ['Folha: nenhuma folha paga encontrada.'];
  const title = `Folha de ${String(payroll.payrollMonth).padStart(2, '0')}/${payroll.payrollYear}`;
  if (payroll.payrollStatus === 'stale') return [`${title}: antiga demais, os valores não são mostrados.`];
  const { totals } = payroll;
  return [
    title,
    `  Data de pagamento: ${formatDate(payroll.paymentDate)}`,
    ...(totals
      ? [
          `  Total de créditos: ${formatMoney(totals.credits)}`,
          `  Total de descontos: ${formatMoney(totals.deductions)}`,
          `  Valor líquido: ${formatMoney(totals.net)}`,
        ]
      : ['  Totais: não mostrados. Algum está ausente, ou créditos menos descontos não dá o valor líquido.']),
    `  INSS: ${formatSafeAmount(payroll.inss)}`,
    `  Imposto de Renda: ${formatSafeAmount(payroll.incomeTax)}`,
    `  Depósito do FGTS: ${formatSafeAmount(payroll.fgtsDeposit)}`,
  ];
}

const formatPayment = ({ admissionDate, salary, bank, payroll }: PaymentData): string[] => [
  `Admissão: ${admissionDate ? formatDate(admissionDate) : 'não informada'}`,
  `Salário do cadastro: ${formatSafeAmount(salary)}`,
  `Banco: ${bank?.name ?? 'não informado'}`,
  ...formatPaymentPayroll(payroll),
];

const formatInstallment = (installment: ThirteenthInstallment | null) =>
  installment
    ? `${formatMoney(installment.net.amount)}, paga em ${formatDate(installment.paymentDate)}`
    : 'sem pagamento em novembro ou dezembro';

function formatThirteenth({ year, installments }: ThirteenthSalary): string[] {
  if (!installments) {
    return [
      `13º de ${year}: não mostrado. Não dá para saber qual é a parcela, falta o valor líquido, ou créditos menos descontos não dá esse valor.`,
    ];
  }
  return [
    `13º de ${year}, valor líquido`,
    `  1ª parcela: ${formatInstallment(installments.first)}`,
    `  2ª parcela: ${formatInstallment(installments.second)}`,
  ];
}

/** Linhas a mostrar de cada consulta */
async function queryLines(source: RmSource, key: EmployeeKey, subject: RmDataSubject): Promise<RmResult<string[]>> {
  if (subject === 'thirteenth-salary') {
    const result = await source.findThirteenthSalary(key);
    return result.status === 'ok' ? { status: 'ok', data: ['', ...formatThirteenth(result.data)] } : result;
  }
  if (subject === 'payment') {
    const result = await source.findPayment(key);
    return result.status === 'ok' ? { status: 'ok', data: ['', ...formatPayment(result.data)] } : result;
  }
  if (subject === 'benefits') {
    const result = await source.findBenefits(key);
    return result.status === 'ok' ? { status: 'ok', data: ['', ...formatBenefits(result.data)] } : result;
  }
  const result = await source.findVacationPeriods(key);
  if (result.status !== 'ok') return result;
  return { status: 'ok', data: result.data.flatMap((period) => ['', ...formatPeriod(period)]) };
}

const NOT_FOUND_TEXT: Record<RmDataSubject, string> = {
  vacation: 'Férias: nenhum período encontrado.',
  benefits: 'Benefícios: nenhum lançamento encontrado. Pode não haver folha paga, ou a última não ter nenhum deles.',
  payment: 'Pagamento e cadastro: nenhum registro encontrado.',
  'thirteenth-salary': '13º: nenhum pagamento encontrado em novembro ou dezembro deste ano ou do anterior.',
};

/** Pergunta no terminal, sem mostrar o que é digitado */
export type AskHidden = (question: string) => Promise<string>;

/** Celular, nascimento e dígitos do CPF; ou o que está fora do formato, sem repetir o que foi digitado */
async function askIdentity(ask: AskHidden): Promise<IdentityKey | string> {
  const phone = parsePhone(await ask('Celular com DDD: '));
  if (!phone) return 'Celular em formato inválido.';
  const birthDate = isoDay((await ask('Data de nascimento (DD/MM/AAAA): ')).trim());
  if (!birthDate) return 'Data de nascimento em formato inválido.';
  const cpfPrefix = (await ask('3 primeiros dígitos do CPF: ')).trim();
  if (!/^\d{3}$/.test(cpfPrefix)) return 'Dígitos do CPF em formato inválido.';
  return { ...phone, birthDate, cpfPrefix };
}

/** Sem nome, chapa, celular nem CPF */
function formatLinks(links: EmploymentLink[]): string[] {
  if (new Set(links.map(({ personCode }) => personCode)).size > 1) {
    return ['Não reconhecido: os dados são de mais de uma pessoa, e o chat não identifica nenhuma.'];
  }
  return [
    'Reconhecido.',
    `Vínculos ativos: ${links.length}`,
    ...links.map(
      ({ contractType, level }, index) =>
        `  Vínculo ${index + 1}: contrato ${contractType ?? 'não definido'}, nível ${level ?? 'não definido'}`,
    ),
  ];
}

/** As mesmas duas consultas da identificação do chat */
async function checkIdentity(source: RmSource, ask: AskHidden, print: (line: string) => void): Promise<number> {
  const identity = await askIdentity(ask);
  if (typeof identity === 'string') {
    print(identity);
    return 1;
  }
  const registration = await source.findRegistration({ areaCode: identity.areaCode, lastDigits: identity.lastDigits });
  const result = registration.status === 'ok' ? await source.findEmploymentLinks(identity) : registration;
  if (result.status === 'unavailable') {
    print(`FALHA na consulta de identificação: ${REASON_TEXT[result.reason]}`);
    return 1;
  }
  if (result.status === 'not-found') {
    print(
      registration.status === 'ok'
        ? 'Não reconhecido: o celular está no cadastro, mas os outros dados não conferem.'
        : 'Não reconhecido: nenhum vínculo ativo com este celular.',
    );
    return 0;
  }
  for (const line of formatLinks(result.data)) print(line);
  return 0;
}

interface CheckRequest {
  key: EmployeeKey;
  subject: RmDataSubject;
}

/** undefined sem argumentos; 'invalid' fora do formato */
function parseRequest(args: readonly string[]): CheckRequest | undefined | 'identity' | 'invalid' {
  if (args.length === 0) return undefined;
  // Só a palavra: os dados no comando ficariam no histórico do terminal
  if (args[0] === 'identity') return args.length === 1 ? 'identity' : 'invalid';
  const [company = '', employeeNumber = '', subject = 'vacation'] = args;
  if (args.length > 3 || !/^\d{1,9}$/.test(company) || !/^\S{1,16}$/.test(employeeNumber)) return 'invalid';
  if (!isSubject(subject)) return 'invalid';
  return { key: { companyCode: Number(company), employeeNumber }, subject };
}

/** Devolve o código de saída: 0 deu certo, 1 falhou ou o usuário pode gravar */
export async function runRmCheck(
  args: readonly string[],
  source: RmSource,
  print: (line: string) => void,
  /** Ausente quando o comando não está em um terminal */
  ask?: AskHidden,
): Promise<number> {
  const request = parseRequest(args);
  if (request === 'invalid') {
    print(USAGE);
    return 1;
  }
  if (request === 'identity' && !ask) {
    print('rm:check identity pergunta os dados e precisa de um terminal. No servidor, use docker compose exec sem o -T.');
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
  if (!request) return 0;
  if (request === 'identity') return ask ? checkIdentity(source, ask, print) : 1;

  const { key, subject } = request;
  const result = await queryLines(source, key, subject);
  if (result.status === 'unavailable') {
    print(`FALHA na consulta de ${SUBJECT_TEXT[subject]}: ${REASON_TEXT[result.reason]}`);
    return 1;
  }
  if (result.status === 'not-found') {
    print(NOT_FOUND_TEXT[subject]);
    return 0;
  }
  for (const line of result.data) print(line);
  return 0;
}
