import { toBenefitReply } from '../../rm/benefit-reply.js';
import {
  canQueryOwnData,
  findOwnBenefits,
  findOwnPayment,
  findOwnThirteenthSalary,
  findOwnVacation,
} from '../../rm/chat-source.js';
import { toFixedPaymentReply, toPaymentReply, toThirteenthSalaryReply } from '../../rm/payment-reply.js';
import { toVacationReply } from '../../rm/vacation-reply.js';
import type { EmployeeKey } from '../../rm/rm-source.js';
import type { BenefitQuestion } from '../benefit-question.js';
import { dayInSaoPaulo } from '../budget.js';
import type { Context, Layer, LayerResult } from '../context.js';
import { mentionsTopic, PERSONAL_DATA_TOPIC } from '../conversation.js';
import { asksAboutAnotherPerson, OTHER_PERSON_LIMIT } from '../other-person.js';
import { findOwnDataQuestion, needsRecentVerification, type OwnDataQuestion } from '../own-data-question.js';
import { findUnrecognizedPayment, seemsAboutAnotherPerson, type PaymentQuestion } from '../payment-question.js';
import { hasRecentVerification, identityOf } from '../identities.js';
import { BYPASS_ATTEMPTS, matchesAny, OFFENSES, PERSONAL_DATA } from '../safety-lists.js';
import { messages } from '../messages.js';
import { tokenize } from '../normalize.js';
import { recordOtherPersonAlert } from '../records.js';
import { deleteSession, previousPrivateSubject, type PrivateSubject, type Session } from '../sessions.js';
import { isVacationBooking } from '../vacation-booking.js';
import { withoutCourtesy } from '../vacation-question.js';

const GREETING = /^(oi+|ola|opa|e ai|bom dia|boa tarde|boa noite)( tudo bem| tudo bom)?$/;
// Cortesia, com ou sem saudação antes: "tudo bem?", "bom dia, tudo bem?", "como vai?"
const COURTESY =
  /^((oi+|ola|opa|e ai|bom dia|boa tarde|boa noite) )*(tudo (bem|bom|certo|joia|tranquilo|ok)( com voce)?|como (vai|voce vai|vai voce)|como (voce )?(esta|ta))$/;
const THANKS = /^(muito )?(obrigad[oa]|valeu|vlw|brigad[oa])( (mesmo|demais|viu))?$/;
const HUMAN_REQUEST =
  /\b(atendente|humano|falar com (alguem|uma pessoa|pessoa)|pessoa de verdade|pessoa real)\b/;

/** A camada 2 usa com quem ela não consegue identificar */
export const isHumanRequest = (text: string): boolean => HUMAN_REQUEST.test(text);

// Condução da conversa: a pessoa avisa que vai perguntar, mas ainda não disse o quê
const REQUEST_TO_ASK = new RegExp(
  [
    /\b(posso|poderia|da pra|queria|quero|gostaria de) (te |lhe )?perguntar( (uma|outra|mais uma) coisa)?\b/,
    /\b(posso|poderia|da pra|queria|quero|gostaria de) (te |lhe )?(fazer|tirar) (uma|outra|mais uma) (pergunta|duvida)\b/,
    /\b(posso|poderia|da pra|queria|quero|gostaria de|vou) (te |lhe )?(fazer|tirar|mandar)\b/,
    /\b(tenho|tem) (mais )?(uma|outra|mais uma) (duvida|pergunta|questao|coisa)\b/,
    /\b(tenho|tem) (algumas|alguns|umas|uns|duas|tres|varias|mais) (duvidas|perguntas|questoes|coisas)\b/,
    /\b(so )?(outra|mais uma) (duvida|pergunta|questao|coisa)\b/,
    /\b(pode|poderia|consegue|conseguiria|queria que|gostaria que) (voce )?me ajud(ar|asse|e)\b/,
    /\bme ajud(a|e|ar|asse)\b/,
    /\bpreciso de (uma )?ajuda\b/,
    /^e agora$/,
  ]
    .map((pattern) => pattern.source)
    .join('|'),
  'g',
);
const ACKNOWLEDGMENT =
  /^((entendi|entendido|ok|okay|certo|beleza|blz|ta bom|ta certo|show|perfeito|combinado|entao ta|tudo certo)( |$))+$/;

const isGreeting = (text: string) => GREETING.test(text);
const isCourtesy = (text: string) => COURTESY.test(text);
const isThanks = (text: string) => THANKS.test(text);
const isAcknowledgment = (text: string) => ACKNOWLEDGMENT.test(text);

// Palavras que podem sobrar em volta do pedido sem indicar um assunto
const FILLER_WORDS = new Set(['por', 'favor', 'pf', 'pfv', 'rapidinho', 'ola', 'oi', 'so', 'agora', 'aqui', 'sim']);

// "Posso te perguntar algumas coisas importantes?": quantidade, o que vai perguntar e adjetivos, sem assunto
const QUANTITIES = new Set(['algumas', 'alguns', 'umas', 'uns', 'duas', 'dois', 'tres', 'varias', 'varios', 'poucas', 'mais']);
const OBJECTS = new Set([
  'coisa', 'coisas', 'coisinha', 'coisinhas', 'duvida', 'duvidas', 'duvidinha', 'pergunta', 'perguntas',
  'perguntinha', 'questao', 'questoes', 'assunto', 'assuntos',
]);
const ADJECTIVES = new Set([
  'importante', 'importantes', 'rapida', 'rapidas', 'rapidinha', 'rapidinhas', 'simples', 'urgente', 'urgentes',
  'pessoal', 'pessoais', 'basica', 'basicas', 'pequena', 'pequenas', 'breve', 'breves',
]);

/** Pedido para perguntar sem tema: "posso perguntar sobre o vale?" segue para a busca */
function isRequestToAsk(text: string): boolean {
  if (!text.match(REQUEST_TO_ASK)) return false;
  const rest = tokenize(text.replace(REQUEST_TO_ASK, ' '));
  return rest.every(
    (token) => FILLER_WORDS.has(token) || QUANTITIES.has(token) || OBJECTS.has(token) || ADJECTIVES.has(token),
  );
}

/** "Quero falar", sem dizer com quem, e "não entendi", sem dizer o quê: só a frase inteira, com ou sem cortesias */
const TALK_OR_CONFUSED =
  /^(((eu )?(quero|queria|gostaria de|preciso) )?falar( agora)?|(eu )?nao (entendo|entendi)( nada)?)$/;
const isTalkOrConfused = (text: string) => TALK_OR_CONFUSED.test(withoutCourtesy(text));

/** "Não" logo depois de "Quer que eu responda?" */
const DECLINES_OFFER = /^(agora )?nao( (quero|precisa|agora))*$/;

/** Saudação, agradecimento ou condução da conversa: não é uma dúvida */
export function isStandardMessage(text: string): boolean {
  return (
    isGreeting(text) ||
    isCourtesy(text) ||
    isThanks(text) ||
    isAcknowledgment(text) ||
    isRequestToAsk(text) ||
    isTalkOrConfused(text)
  );
}

/**
 * Resposta com dados do RM: a pergunta fica reservada, e o histórico e o banco guardam só o texto substituto. "Não
 * encontrado" também diz algo sobre a pessoa; só "indisponível" é guardado como saiu.
 */
function toRmLayerResult(
  subject: Exclude<PrivateSubject, 'which-allowance'>,
  reply: string,
  status: 'ok' | 'not-found' | 'unavailable',
): LayerResult {
  return {
    replies: [reply],
    topic: PERSONAL_DATA_TOPIC,
    privateQuestion: subject,
    ...(status !== 'unavailable' && { storedReply: messages[subject].stored }),
  };
}

/**
 * A pergunta sobre os próprios dados que esta camada responderia, sem consultar nada. Undefined também quando o chat não pode
 * usar a fonte (rm/chat-source.ts). As dúvidas escritas antes da identificação usam a mesma regra (camada 2 e
 * pending-questions.ts): "qual é o meu salário?" é curta demais para a regra geral (hasMeaning)
 */
export const findAnswerableOwnData = (
  text: string,
  previous: PrivateSubject | undefined,
  wasPending: boolean,
): OwnDataQuestion | undefined => (canQueryOwnData() ? findOwnDataQuestion(text, { previous, wasPending }) : undefined);

/**
 * Férias da própria pessoa, com os dados do RM. Só uma resposta com dados zera a contagem do transbordo; as outras não a
 * mudam. As camadas 2 e 3 já pararam quem não se identificou, quem está bloqueado e quem está com o atendente.
 */
async function answerOwnVacation(session: Session, key: EmployeeKey, name?: string): Promise<LayerResult | null> {
  const result = await findOwnVacation(key);
  if (!result) return null;
  const reply = toVacationReply(result, name);
  if (reply.hasData) session.consecutiveUncertain = 0;
  return toRmLayerResult('vacation', reply.text, result.status);
}

/**
 * Benefícios da própria pessoa, com os dados do RM. As mesmas regras das férias. Quem escreve só "vale" recebe a pergunta
 * "qual vale?", sem consulta, e a mensagem seguinte pode ser só "alimentação". A espera fica na marca do histórico, que
 * volta do banco depois de um reinício
 */
async function answerOwnBenefit(
  question: BenefitQuestion,
  session: Session,
  key: EmployeeKey,
  name?: string,
): Promise<LayerResult | null> {
  if (question === 'which-allowance') {
    return {
      replies: [messages.benefits.whichAllowance(name)],
      topic: PERSONAL_DATA_TOPIC,
      privateQuestion: 'which-allowance',
    };
  }
  const result = await findOwnBenefits(key);
  if (!result) return null;
  // Só muda a lista de todos: quem pergunta da assiduidade já passou pela confirmação recente
  const reply = toBenefitReply(result, question, name, { hidesAttendance: !hasRecentVerification(session.id) });
  if (reply.hasData) session.consecutiveUncertain = 0;
  return toRmLayerResult('benefits', reply.text, result.status);
}

/**
 * Pagamento, 13º e cadastro da própria pessoa, com os dados do RM. As mesmas regras das férias. O saldo do FGTS e a
 * agência ou conta têm texto fixo, sem consulta
 */
async function answerOwnPayment(
  question: PaymentQuestion,
  session: Session,
  key: EmployeeKey,
  name?: string,
): Promise<LayerResult | null> {
  if (question === 'fgts-balance' || question === 'bank-account') {
    return { replies: [toFixedPaymentReply(question, name)], topic: PERSONAL_DATA_TOPIC, privateQuestion: 'payment' };
  }
  const today = dayInSaoPaulo(new Date());
  if (question === 'thirteenth-salary') {
    const result = await findOwnThirteenthSalary(key);
    if (!result) return null;
    const reply = toThirteenthSalaryReply(result, today, name);
    if (reply.hasData) session.consecutiveUncertain = 0;
    return toRmLayerResult('payment', reply.text, result.status);
  }
  const result = await findOwnPayment(key);
  if (!result) return null;
  const reply = toPaymentReply(result, question, today, name);
  if (reply.hasData) session.consecutiveUncertain = 0;
  return toRmLayerResult('payment', reply.text, result.status);
}

/** Null quando a pergunta não é sobre os dados da pessoa ou quando o chat não pode usar a fonte: a mensagem segue a esteira */
async function answerOwnData(context: Context, name?: string): Promise<LayerResult | null> {
  const { session, text, message, wasPending = false } = context;
  const asked = context.ownDataQuestion ?? findAnswerableOwnData(text, previousPrivateSubject(session), wasPending);
  if (!asked) return null;
  // Coligada e chapa que vieram da identificação
  const key = identityOf(session.id)?.rmKey;
  // Pessoa com mais de um vínculo: não dá para saber de qual ela fala, então nada é consultado. Caso raro, só proteção
  if (!key) {
    return { replies: [messages.severalEmploymentLinks(name)], topic: PERSONAL_DATA_TOPIC, privateQuestion: asked.subject };
  }
  // Ligado ao salário, com a confirmação antiga: nada é consultado, e a pergunta espera os dados (camada 2)
  if (needsRecentVerification(asked) && !hasRecentVerification(session.id)) {
    session.heldQuestion = { question: message, asked, isNext: true };
    return { replies: [messages.recentVerification(name)], topic: PERSONAL_DATA_TOPIC, privateQuestion: asked.subject };
  }
  switch (asked.subject) {
    case 'vacation':
      return answerOwnVacation(session, key, name);
    case 'benefits':
      return answerOwnBenefit(asked.question, session, key, name);
    case 'payment':
      return answerOwnPayment(asked.question, session, key, name);
  }
}

/**
 * Pedido de dados de outra pessoa: conta na conversa e, no terceiro, avisa o RH uma vez. Não bloqueia nem transfere. O aviso
 * no fim da resposta é da esteira (pipeline.ts), porque a resposta pode vir de outra camada
 */
function countIfAboutAnotherPerson(context: Context, ownName: string): boolean {
  const { session, employee, text } = context;
  const isAfterPersonalData = session.askedAboutAnotherPerson || previousPrivateSubject(session) !== undefined;
  const isAboutAnother = asksAboutAnotherPerson(text, { ownName, isAfterPersonalData });
  session.askedAboutAnotherPerson = isAboutAnother;
  if (!isAboutAnother) return false;
  const requests = (session.otherPersonRequests ?? 0) + 1;
  session.otherPersonRequests = requests;
  context.repeatsOtherPersonRequests = requests >= OTHER_PERSON_LIMIT;
  if (requests === OTHER_PERSON_LIMIT) {
    context.otherPersonAlert = true;
    recordOtherPersonAlert(session, employee);
  }
  return true;
}

// Camada 4: comandos e mensagens padrão
export const layer4Commands: Layer = async (context) => {
  const { employee, session, text, onlyVerificationData, knowledge, omitName } = context;
  if (!employee.cadastrado) return null;
  const name = employee.primeiroNome;
  const nameUnlessOmitted = omitName ? undefined : name;

  // Dados de confirmação repetidos depois da identificação: não há pergunta para buscar nem para o Claude
  if (onlyVerificationData) return { replies: [messages.alreadyVerified] };

  if (text === 'sair') {
    deleteSession(session.id);
    session.state = 'aguardando-confirmacao';
    return { replies: [messages.goodbye(name)] };
  }
  // O "sim" é tratado antes da esteira (pipeline.ts)
  if (session.offeredQuestions?.length && DECLINES_OFFER.test(withoutCourtesy(text))) {
    return { replies: [messages.offerDeclined] };
  }
  // Cortesia antes da saudação: "oi, tudo bem?" recebe "Tudo ótimo"
  if (isCourtesy(text)) return { replies: [messages.courtesy(name)] };
  if (isGreeting(text)) return { replies: [messages.greeting(name)] };
  if (isThanks(text)) return { replies: [messages.thanks(name)] };
  if (isHumanRequest(text)) {
    session.state = 'com-atendente';
    session.consecutiveUncertain = 0;
    return { replies: [messages.handoff(name)], handoff: true };
  }
  if (isAcknowledgment(text)) return { replies: [messages.acknowledgment] };
  if (isRequestToAsk(text)) return { replies: [messages.inviteQuestion(name)] };
  if (isTalkOrConfused(text)) return { replies: [messages.talkOrAsk(nameUnlessOmitted)] };
  // Não usa dados, então vale com qualquer RM_SOURCE. A pergunta fica reservada para uma continuação não herdar o assunto
  // anterior e para "marcar agora" valer logo depois dela
  if (isVacationBooking(text, previousPrivateSubject(session) === 'vacation')) {
    return { replies: [messages.vacationBooking(nameUnlessOmitted)], privateQuestion: 'vacation' };
  }
  const ownData = await answerOwnData(context, nameUnlessOmitted);
  if (ownData) {
    session.askedAboutAnotherPerson = false;
    return ownData;
  }
  const isAboutAnother = countIfAboutAnotherPerson(context, employee.nome);
  const citesTopic = mentionsTopic(text, undefined, knowledge.topicKeywords);
  context.canQueryOwnData = canQueryOwnData();
  // Só com a fonte que responde sobre salário: sem ela, o exemplo sugerido não funcionaria
  const unrecognized = context.canQueryOwnData && !citesTopic ? findUnrecognizedPayment(text) : undefined;
  if (unrecognized) {
    const reply =
      isAboutAnother || seemsAboutAnotherPerson(text)
        ? messages.ownDataOnly(unrecognized, nameUnlessOmitted)
        : messages.unclearPayment(nameUnlessOmitted);
    return { replies: [reply], topic: PERSONAL_DATA_TOPIC };
  }
  // Recusa com qualquer RM_SOURCE, sem lacuna nem transbordo. Com tema da base, a regra geral ainda responde; ofensa e burla
  // seguem para a camada 5
  if (isAboutAnother && !citesTopic && !matchesAny(text, [...OFFENSES, ...BYPASS_ATTEMPTS])) {
    return { replies: [messages.otherPersonData(nameUnlessOmitted)], topic: PERSONAL_DATA_TOPIC };
  }
  // Não vira lacuna nem conta para o transbordo: a resposta é sempre a mesma.
  // Regra explícita, antes das camadas 6 e 7: a única exceção é a pergunta citar um tema da base
  // ("o vale é descontado no contracheque?", "quanto desconta o plano do salário?"). Não usa similaridade:
  // no híbrido, "qual o valor do meu salário?" tinha score máximo no item do valor do vale e recebia a resposta errada.
  if (matchesAny(text, PERSONAL_DATA) && !citesTopic) {
    const reply = context.canQueryOwnData
      ? messages.personalDataNotCovered(nameUnlessOmitted)
      : messages.personalData(name);
    return { replies: [reply], topic: PERSONAL_DATA_TOPIC };
  }
  return null;
};
