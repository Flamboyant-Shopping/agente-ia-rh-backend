import type { Layer } from '../context.js';
import { recordFailedAttempt, resetAttempts } from '../employee-control.js';
import { hasMeaning } from '../conversation.js';
import { messages } from '../messages.js';
import { normalizeText } from '../normalize.js';
import { recordAlert } from '../records.js';
import type { Session } from '../sessions.js';
import { isStandardMessage } from './layer4-commands.js';

// Aceita "12/03/1990, 123", "12/03/1990 123", "12-03-1990 123" e "12031990 123"
const VERIFICATION_FORMAT = /(\d{2})[/.-]?(\d{2})[/.-]?(\d{4})\D+(\d{3})/;

// Parece uma tentativa de confirmação: algo como uma data ou uma sequência de 3 dígitos
const LOOKS_LIKE_VERIFICATION = /\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}|\d{8}|(^|\D)\d{3}(\D|$)/;

// Apresentação, com ou sem saudação antes: "o meu nome é Bruno", "sou o Bruno Lima", "aqui é a Ana"
const INTRODUCTION =
  /^((oi+|ola|opa|e ai|bom dia|boa tarde|boa noite) )*((o )?meu nome (e|eh)|me chamo|aqui (e|eh)( o| a)?|(eu )?sou( o| a)?|e( o| a)) [a-z]+( [a-z]+){0,2}$/;

/** Só pergunta de conteúdo (mesma regra da lacuna) vira dúvida pendente: saudação, apresentação e "ok" não */
function isPendingQuestion(message: string, text: string): boolean {
  return hasMeaning(message, text) && !isStandardMessage(text) && !INTRODUCTION.test(text);
}

/** Dúvidas guardadas antes da confirmação; as mais antigas saem */
const MAX_PENDING = 3;

/** Guarda a dúvida no fim da fila; repetida, só passa para o fim */
function storePendingQuestion(session: Session, message: string, text: string) {
  const queue = session.pendingQuestions.filter((question) => normalizeText(question) !== text);
  queue.push(message);
  session.pendingQuestions = queue.slice(-MAX_PENDING);
}

function parseVerification(message: string) {
  const match = VERIFICATION_FORMAT.exec(message);
  if (!match) return null;
  const [, day, month, year, digits] = match;
  return { birthDate: `${day}/${month}/${year}`, cpfPrefix: digits };
}

// Camada 2: identificação do colaborador
export const layer2Identification: Layer = async ({ employee, session, message, text }) => {
  if (!employee.cadastrado) {
    session.state = 'bloqueado';
    return { replies: [messages.unregistered] };
  }

  // O perfil bloqueado é tratado antes da esteira (pipeline.ts)
  if (session.state !== 'aguardando-confirmacao') return null;

  // Primeira mensagem: cumprimenta e guarda a dúvida, se houver, para depois da confirmação
  if (!session.verificationRequested) {
    session.verificationRequested = true;
    if (isPendingQuestion(message, text)) storePendingQuestion(session, message, text);
    return { replies: [messages.askVerification(employee.primeiroNome)] };
  }

  // Outra coisa no lugar da confirmação (ex.: a dúvida repetida): não conta tentativa
  if (!LOOKS_LIKE_VERIFICATION.test(message)) {
    if (isPendingQuestion(message, text)) storePendingQuestion(session, message, text);
    return { replies: [messages.verificationReminder] };
  }

  const parsed = parseVerification(message);
  const correct =
    parsed !== null &&
    parsed.birthDate === employee.confirmacao.nascimento &&
    parsed.cpfPrefix === employee.confirmacao.digitosCpf;

  if (correct) {
    session.state = 'identificado';
    resetAttempts(employee.id);
    // A mais recente é respondida; as outras só são lembradas no mesmo balão
    const pending = session.pendingQuestions;
    session.pendingQuestions = [];
    const latest = pending.at(-1);
    if (latest) {
      return {
        replies: [messages.verifiedWithQuestion(employee.primeiroNome)],
        reprocess: latest,
        otherPendingQuestions: pending.slice(0, -1),
      };
    }
    return { replies: [messages.verified(employee.primeiroNome)] };
  }

  // As tentativas contam para o perfil: abrir outra sessão não dá novas chances
  const remaining = recordFailedAttempt(employee.id);
  if (remaining === 0) {
    session.state = 'bloqueado';
    recordAlert(employee.id, 'identificacao', message);
    return { replies: [messages.locked] };
  }
  return { replies: [messages.verificationFailed(remaining)] };
};
