// Alertas e lacunas da demonstração, só em memória (mais recentes primeiro)

export type AlertType = 'identificacao' | 'conduta' | 'burla';

export interface Alert {
  perfilId: string;
  tipo: AlertType;
  trecho: string;
  horario: string;
}

export interface Gap {
  perfilId: string;
  pergunta: string;
  horario: string;
}

const MAX_RECORDS = 200;
const EXCERPT_LENGTH = 120;

const alerts: Alert[] = [];
const gaps: Gap[] = [];

function insert<T>(list: T[], record: T) {
  list.unshift(record);
  if (list.length > MAX_RECORDS) list.pop();
}

export function recordAlert(employeeId: string, type: AlertType, message: string) {
  insert(alerts, {
    perfilId: employeeId,
    tipo: type,
    // Na identificação, a tentativa pode ter CPF e nascimento reais: os dígitos são mascarados
    trecho: (type === 'identificacao' ? message.replace(/\d/g, '*') : message).slice(0, EXCERPT_LENGTH),
    horario: new Date().toISOString(),
  });
}

export function recordGap(employeeId: string, question: string) {
  insert(gaps, { perfilId: employeeId, pergunta: question, horario: new Date().toISOString() });
}

/** Apaga alertas e lacunas (usado nos testes) */
export function clearRecords() {
  alerts.length = 0;
  gaps.length = 0;
}

export function listAlerts(): Alert[] {
  return [...alerts];
}

export function listGaps(): Gap[] {
  return [...gaps];
}
