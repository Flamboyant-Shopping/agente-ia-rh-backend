import type { Context, Layer } from '../context.js';
import { recordFailedAttempt, resetAttempts } from '../employee-control.js';
import { hasMeaning } from '../conversation.js';
import { messages } from '../messages.js';
import { normalizeText } from '../normalize.js';
import { recordAlert } from '../records.js';
import type { Session } from '../sessions.js';
import { LOOKS_LIKE_VERIFICATION, VERIFICATION_FORMAT } from '../../security/verification-data.js';
import { isAnswerableOwnPayment, isStandardMessage } from './layer4-commands.js';

// Apresentação, com ou sem saudação antes: "o meu nome é Bruno", "sou o Bruno Lima", "aqui é a Ana"
const INTRODUCTION =
  /^((oi+|ola|opa|e ai|bom dia|boa tarde|boa noite) )*((o )?meu nome (e|eh)|me chamo|aqui (e|eh)( o| a)?|(eu )?sou( o| a)?|e( o| a)) [a-z]+( [a-z]+){0,2}$/;

/**
 * Só pergunta de conteúdo (mesma regra da lacuna) vira dúvida pendente: saudação, apresentação e "ok" não. A pergunta
 * sobre o próprio pagamento, que pode ter uma palavra só ("meu salário"), também vira, quando o chat pode respondê-la
 */
function isPendingQuestion(context: Context): boolean {
  const { message, text, knowledge } = context;
  if (isAnswerableOwnPayment(context)) return true;
  return hasMeaning(message, text, knowledge.topicKeywords) && !isStandardMessage(text) && !INTRODUCTION.test(text);
}

/** Dúvidas guardadas antes da confirmação; as mais antigas saem */
const MAX_PENDING = 3;

/**
 * Guarda a dúvida no fim da fila; repetida, só passa para o fim. Fica como foi escrita, porque é o texto original
 * que decide se ela pode ser gravada: os dados de confirmação saem quando a esteira a responde (pipeline.ts)
 */
function storePendingQuestion(session: Session, originalMessage: string) {
  const text = normalizeText(originalMessage);
  const queue = session.pendingQuestions.filter((question) => normalizeText(question) !== text);
  queue.push(originalMessage);
  session.pendingQuestions = queue.slice(-MAX_PENDING);
}

function parseVerification(message: string) {
  const match = VERIFICATION_FORMAT.exec(message);
  if (!match) return null;
  const [, day, month, year, digits] = match;
  return { birthDate: `${day}/${month}/${year}`, cpfPrefix: digits };
}

// Camada 2: identificação do colaborador
export const layer2Identification: Layer = async (context) => {
  const { employee, session, originalMessage } = context;
  if (!employee.cadastrado) {
    session.state = 'bloqueado';
    return { replies: [messages.unregistered] };
  }

  // O perfil bloqueado é tratado antes da esteira (pipeline.ts)
  if (session.state !== 'aguardando-confirmacao') return null;

  // Primeira mensagem: cumprimenta e guarda a dúvida, se houver, para depois da confirmação
  if (!session.verificationRequested) {
    session.verificationRequested = true;
    if (isPendingQuestion(context)) storePendingQuestion(session, originalMessage);
    return { replies: [messages.askVerification(employee.primeiroNome)] };
  }

  // Outra coisa no lugar da confirmação (ex.: a dúvida repetida): não conta tentativa
  if (!LOOKS_LIKE_VERIFICATION.test(originalMessage)) {
    if (isPendingQuestion(context)) storePendingQuestion(session, originalMessage);
    return { replies: [messages.verificationReminder] };
  }

  const parsed = parseVerification(originalMessage);
  const correct =
    parsed !== null &&
    parsed.birthDate === employee.confirmacao.nascimento &&
    parsed.cpfPrefix === employee.confirmacao.digitosCpf;

  if (correct) {
    const { returnToHumanAgent } = session;
    session.state = returnToHumanAgent ? 'com-atendente' : 'identificado';
    session.returnToHumanAgent = false;
    resetAttempts(employee.id);
    // A mais recente é respondida; as outras só são lembradas no mesmo balão
    const pending = session.pendingQuestions;
    session.pendingQuestions = [];
    const latest = pending.at(-1);
    // Conversa retomada que estava com o atendente: a dúvida é encaminhada para ele, sem resposta do bot
    if (latest && returnToHumanAgent) {
      return { replies: [messages.verifiedWithQuestion(employee.primeiroNome)], reprocess: latest };
    }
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
    recordAlert(session, employee, 'identificacao', originalMessage);
    return { replies: [messages.locked] };
  }
  return { replies: [messages.verificationFailed(remaining)] };
};
