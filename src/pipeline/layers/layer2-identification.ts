import type { Context, Layer, LayerResult } from '../context.js';
import { startConversationForAnotherPerson } from '../conversation-persistence.js';
import { isLocked, recordFailedAttempt, resetAttempts } from '../employee-control.js';
import { hasMeaning } from '../conversation.js';
import { checkRegistration, verifyIdentity } from '../identification.js';
import { saveIdentity, type Identity } from '../identities.js';
import { messages } from '../messages.js';
import { normalizeText } from '../normalize.js';
import { recordAlert } from '../records.js';
import { previousPrivateSubject, type Session } from '../sessions.js';
import { isPendingEmployee } from '../../domain/types.js';
import {
  hasVerificationPair,
  isVerificationReply,
  LOOKS_LIKE_VERIFICATION,
  VERIFICATION_FORMAT,
} from '../../security/verification-data.js';
import { findAnswerableOwnData, isHumanRequest, isStandardMessage } from './layer4-commands.js';

// Apresentação, com ou sem saudação antes: "o meu nome é Bruno", "sou o Bruno Lima", "aqui é a Ana"
const INTRODUCTION =
  /^((oi+|ola|opa|e ai|bom dia|boa tarde|boa noite) )*((o )?meu nome (e|eh)|me chamo|aqui (e|eh)( o| a)?|(eu )?sou( o| a)?|e( o| a)) [a-z]+( [a-z]+){0,2}$/;

/**
 * Só pergunta de conteúdo (mesma regra da lacuna) vira dúvida pendente: saudação, apresentação e "ok" não. A pergunta
 * sobre os próprios dados (férias, benefícios, pagamento e 13º), que pode ter uma palavra só ("meu salário", "vale"), também
 * vira, quando o chat pode respondê-la
 */
function isPendingQuestion({ message, text, knowledge, session }: Context): boolean {
  if (findAnswerableOwnData(text, previousPrivateSubject(session), true)) return true;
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

/** Dados certos: a conversa segue, com a dúvida guardada */
function finishVerification(session: Session, employeeId: string, name: string): LayerResult {
  const { returnToHumanAgent } = session;
  session.state = returnToHumanAgent ? 'com-atendente' : 'identificado';
  session.returnToHumanAgent = false;
  session.humanAgentOffered = undefined;
  resetAttempts(employeeId);
  const pending = session.pendingQuestions;
  session.pendingQuestions = [];
  if (pending.length === 0) return { replies: [messages.verified(name)] };
  return {
    replies: [messages.verifiedWithQuestion(name)],
    // Conversa retomada que estava com o atendente: só a mais recente é encaminhada para ele, sem resposta do bot
    pendingQuestions: returnToHumanAgent ? pending.slice(-1) : pending,
  };
}

/** O mesmo, com a identificação do RM. Se antes era outra pessoa no mesmo celular, ela não vê nada da conversa anterior */
async function finishRmVerification(context: Context, identity: Identity): Promise<LayerResult> {
  const { personId, heldQuestion } = context.session;
  const isAnotherPerson = personId !== undefined && personId !== identity.personId;
  if (isAnotherPerson) context.session = await startConversationForAnotherPerson(context.session);
  const { session } = context;
  session.personId = identity.personId;
  // Começa de novo os dois prazos: o geral e o dos dados ligados ao salário
  saveIdentity(session.id, identity);
  const name = identity.employee.primeiroNome;
  const result = finishVerification(session, identity.employee.id, name);
  // A pergunta que esperava era da pessoa anterior: a nova não fica sabendo dela
  if (!heldQuestion || isAnotherPerson) return result;
  session.heldQuestion = undefined;
  return {
    replies: [messages.verifiedWithQuestion(name)],
    pendingQuestions: [heldQuestion.question],
    ownDataQuestion: heldQuestion.asked,
  };
}

/** As tentativas contam para o perfil: abrir outra sessão não dá novas chances */
function failVerification({ session, employee, originalMessage }: Context): LayerResult {
  const remaining = recordFailedAttempt(employee.id);
  if (remaining === 0) {
    session.state = 'bloqueado';
    recordAlert(session, employee, 'identificacao', originalMessage);
    return { replies: [messages.locked] };
  }
  return { replies: [messages.verificationFailed(remaining)] };
}

/** Resposta à confirmação conferida no RM */
async function verifyWithRm(context: Context, parsed: ReturnType<typeof parseVerification>): Promise<LayerResult> {
  const { employee, session } = context;
  if (!parsed) return failVerification(context);
  const outcome = await verifyIdentity(employee, parsed.birthDate, parsed.cpfPrefix);
  // Outra mensagem pode ter bloqueado o celular durante a consulta: o acerto que chega depois não vale
  if (isLocked(employee.id)) {
    session.state = 'bloqueado';
    return { replies: [messages.locked] };
  }
  switch (outcome.status) {
    case 'verified':
      return finishRmVerification(context, outcome.identity);
    case 'mismatch':
      return failVerification(context);
    case 'unavailable':
      return { replies: [messages.registrationUnavailable] };
    case 'ambiguous':
      session.humanAgentOffered = true;
      return { replies: [messages.ambiguousIdentity] };
  }
}

/**
 * Quem já se identificou e pediu um dado ligado ao salário confirma os dados de novo, com as mesmas regras de tentativas e
 * bloqueio. Na mensagem seguinte ao pedido, basta parecer uma confirmação; depois de outro assunto, só a data completa com os
 * 3 dígitos. Null para qualquer outra mensagem: ela é atendida normalmente, e a pergunta continua à espera
 */
async function verifyAgain(context: Context): Promise<LayerResult | null> {
  const { heldQuestion } = context.session;
  if (context.session.state !== 'identificado' || !heldQuestion) return null;
  const { originalMessage } = context;
  if (hasVerificationPair(originalMessage) || (heldQuestion.isNext && isVerificationReply(originalMessage))) {
    return verifyWithRm(context, parseVerification(originalMessage));
  }
  heldQuestion.isNext = false;
  return null;
}

// Camada 2: identificação do colaborador, pelo RM (identification.ts) ou pela lista fictícia
export const layer2Identification: Layer = async (context) => {
  const { employee, session, originalMessage, text } = context;
  const isPending = isPendingEmployee(employee);
  if (!employee.cadastrado && !isPending) {
    session.state = 'bloqueado';
    return { replies: [messages.unregistered] };
  }

  // O perfil bloqueado é tratado antes da esteira (pipeline.ts)
  if (session.state !== 'aguardando-confirmacao') return verifyAgain(context);

  // Primeira mensagem: cumprimenta e guarda a dúvida, se houver, para depois da confirmação
  if (!session.verificationRequested) {
    const registration = isPending ? await checkRegistration(employee) : 'registered';
    if (registration === 'unregistered') {
      session.state = 'bloqueado';
      return { replies: [messages.unregistered] };
    }
    if (isPendingQuestion(context)) storePendingQuestion(session, originalMessage);
    // Sem o cadastro, ainda não pede os dados: a próxima mensagem confere de novo
    if (registration === 'unavailable') return { replies: [messages.registrationUnavailable] };
    session.verificationRequested = true;
    return { replies: [messages.askVerification] };
  }

  // Só para quem não dá para identificar: nos outros casos, o atendente vem depois da confirmação
  if (session.humanAgentOffered && isHumanRequest(text)) {
    session.state = 'com-atendente';
    session.unverifiedHandoff = true;
    session.consecutiveUncertain = 0;
    return { replies: [messages.handoff()], handoff: true };
  }

  // Outra coisa no lugar da confirmação (ex.: a dúvida repetida): não conta tentativa
  if (!LOOKS_LIKE_VERIFICATION.test(originalMessage)) {
    if (isPendingQuestion(context)) storePendingQuestion(session, originalMessage);
    return { replies: [messages.verificationReminder] };
  }

  const parsed = parseVerification(originalMessage);
  if (!employee.cadastrado) return verifyWithRm(context, parsed);

  const correct =
    parsed !== null &&
    parsed.birthDate === employee.confirmacao.nascimento &&
    parsed.cpfPrefix === employee.confirmacao.digitosCpf;
  return correct ? finishVerification(session, employee.id, employee.primeiroNome) : failVerification(context);
};
