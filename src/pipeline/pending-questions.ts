import type { Employee } from '../domain/types.js';
import type { KnowledgeBase } from '../knowledge/knowledge-base.js';
import { toStorablePendingQuestion } from '../security/storable-text.js';
import { withoutVerificationData } from '../security/verification-data.js';
import { isBenefitsList, isUncoveredSubject, mentionedTopics } from './conversation.js';
import { findAnswerableOwnData, isHumanRequest } from './layers/layer4-commands.js';
import { messages } from './messages.js';
import { normalizeText } from './normalize.js';
import { findUnrecognizedPayment } from './payment-question.js';
import {
  BYPASS_ATTEMPTS,
  matchesAny,
  OFFENSES,
  OUT_OF_SCOPE,
  PEOPLE_SUBJECTS,
  PERSONAL_DATA,
} from './safety-lists.js';
import { passesGenerated, searchItems } from './search.js';
import type { PrivateSubject } from './sessions.js';
import { withoutCourtesy } from './vacation-question.js';

// Dúvidas escritas antes da identificação. Depois dela, uma é respondida e as outras são oferecidas pelo assunto: "Você
// também perguntou sobre salário. Quer que eu responda?"

/** Uma dúvida guardada, com o assunto que aparece na oferta. Nunca um valor */
export interface PendingTopic {
  /** Como foi escrita */
  question: string;
  topic: string;
  /** Sobre os dados da própria pessoa: duas do mesmo assunto têm a mesma resposta */
  isOwnData: boolean;
  /** O agente sabe o que fazer com ela, mesmo que não tenha a resposta */
  isUnderstood: boolean;
  /** O assunto pode ser gravado. Quando ele é um trecho da dúvida, só se ela também puder */
  storable: boolean;
}

interface PendingScope {
  knowledge: KnowledgeBase;
  employee: Employee;
  /** Assunto reservado da pergunta anterior (previousPrivateSubject) */
  previous?: PrivateSubject;
}

/** Palavras da dúvida usadas quando ela não tem tema na base */
const WORDS_WITHOUT_TOPIC = 5;

function firstWords(question: string): string {
  const words = question.replace(/[?!.]+$/, '').trim().split(/\s+/);
  const start = words.slice(0, WORDS_WITHOUT_TOPIC).join(' ');
  return `"${words.length > WORDS_WITHOUT_TOPIC ? `${start}...` : start}"`;
}

/** Assuntos com regra própria na esteira, sem depender da busca */
const SUBJECTS_WITH_RULE = [...PEOPLE_SUBJECTS, ...PERSONAL_DATA, ...OFFENSES, ...BYPASS_ATTEMPTS, ...OUT_OF_SCOPE];

async function describe(original: string, { knowledge, employee, previous }: PendingScope): Promise<PendingTopic> {
  const { topicKeywords, retriever } = knowledge;
  const question = withoutVerificationData(original, employee).text;
  const text = normalizeText(question);
  const ownData = findAnswerableOwnData(text, previous, true);
  if (ownData) {
    const topic = messages.ownDataTopic(ownData);
    return { question: original, topic, isOwnData: true, isUnderstood: true, storable: true };
  }
  const citesTopic = mentionedTopics(text, false, topicKeywords).length > 0;
  const isPayment = !citesTopic && findUnrecognizedPayment(text) !== undefined;
  // A base não responde: a busca acharia só o item mais parecido, de outro tema ("meu salário" ficava "Plano de Saúde")
  const isOutsideBase =
    isPayment || isUncoveredSubject(text, topicKeywords) || (!citesTopic && matchesAny(text, PERSONAL_DATA));
  const [top] = isOutsideBase ? [] : await searchItems(knowledge, question, employee);
  const found = passesGenerated(top, retriever.thresholds) ? top : undefined;
  return {
    question: original,
    topic: found ? found.item.tema : firstWords(question),
    isOwnData: false,
    isUnderstood:
      found !== undefined ||
      citesTopic ||
      isPayment ||
      matchesAny(text, SUBJECTS_WITH_RULE) ||
      isHumanRequest(text) ||
      isBenefitsList(text, topicKeywords),
    storable: found !== undefined || toStorablePendingQuestion(original, employee) !== undefined,
  };
}

export const describePendingQuestions = (questions: string[], scope: PendingScope): Promise<PendingTopic[]> =>
  Promise.all(questions.map((question) => describe(question, scope)));

/**
 * A última que o agente entende ou, sem nenhuma, a última. As outras ficam para a oferta, menos a que pergunta o mesmo sobre
 * os dados da pessoa: "qual é o valor do meu vale?" e "vale" têm a mesma resposta. Nunca recebe uma lista vazia
 */
export async function choosePendingQuestion(
  questions: string[],
  scope: PendingScope,
): Promise<{ question: string; others: PendingTopic[] }> {
  if (questions.length === 1) return { question: questions[0], others: [] };
  const described = await describePendingQuestions(questions, scope);
  const understood = described.map(({ isUnderstood }) => isUnderstood).lastIndexOf(true);
  const position = understood >= 0 ? understood : described.length - 1;
  const chosen = described[position];
  const isRepeated = ({ isOwnData, topic }: PendingTopic) => chosen.isOwnData && isOwnData && topic === chosen.topic;
  return {
    question: chosen.question,
    others: described.filter((other, index) => index !== position && !isRepeated(other)),
  };
}

const ACCEPTS = /^((sim|s|quero|claro|pode( ser)?|com certeza|isso|ok|responda|responde|manda)( |$))+$/;

/** "Sim" e parecidos, logo depois de "Quer que eu responda?". Recebe o texto normalizado */
export const acceptsOffer = (text: string): boolean => ACCEPTS.test(withoutCourtesy(text));
