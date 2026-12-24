import type { TopicKeywords } from '../knowledge/topic-keywords.js';
import { hasFollowUpSignal, isUncoveredSubject, mentionedTopics } from './conversation.js';
import { normalizeText } from './normalize.js';

// Quem diz quando entrou e pergunta do vale é respondido sem o Claude, que já errou a regra nos dois casos:
// - até o dia da compra mensal: texto fixo (messages.earlyAdmission). REGRA PROVISÓRIA (pendência L-16, com o RH);
//   quando o RH confirmar, a troca é feita aqui e no texto;
// - depois da compra: a resposta aprovada do item, como está na base.
// Usada na busca (pipeline.ts) e nas camadas 6 e 7.

/** Último dia que conta como entrada antes da compra mensal, ou perto dela */
const LAST_EARLY_DAY = 15;
const LAST_DAY_OF_MONTH = 31;
/** A regra só vale quando a busca encontra este item */
export const ADMISSION_ITEM_ID = 'va-admissao-valor';
const ADMISSION_ITEM_TOPIC = 'Vale Alimentação / Refeição';

// Os padrões leem o texto normalizado: "10/12" vira "10 12"
/** A pessoa fala da própria entrada. "O vale vai entrar dia 10" e "quem entrou dia 10" não contam */
const ADMITTED =
  '(?:entrei|comecei|ingressei|fui (?:admitid|contratad|registrad)[oa]|se eu (?:entrar|comecar|entrasse|comecasse|for admitid[oa])|minha (?:data de )?admissao(?: (?:foi|e|sera))?)';
/** Só estas palavras podem ficar entre a entrada e o dia: "entrei de férias dia 10" não é admissão */
const FILLER =
  '(?: (?:na empresa|no grupo|no flamboyant|no trabalho|a trabalhar|trabalhando|trabalhar|aqui|agora|recentemente|(?:nesse|neste|esse|este) mes|bem|um pouco|pouco|logo))*';
const MONTH =
  '(?:0?[1-9]|1[0-2]|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)';
const NOT_LEAVE = '(?! (?:de|em) (?:ferias|licenca))';

const ADMISSION = new RegExp(
  `(?<negation>\\bnao )?\\b${ADMITTED}${FILLER} (?:` +
    [
      // "antes do dia 15", "até o dia 15", "depois da compra"
      `(?<limit>antes|ate|depois|apos)(?: d?[oae])? (?:dia (?<limitDay>\\d{1,2})|compra)\\b`,
      // "dia 10", "no dia 10", "dia 10/12"
      `(?:no |em |desde o |a partir do )?dia (?<day>\\d{1,2}|primeiro)\\b${NOT_LEAVE}`,
      // "em 10/12", "10 de dezembro"
      `(?:em |no |desde )?(?<dateDay>\\d{1,2}) (?:de )?${MONTH}\\b${NOT_LEAVE}`,
    ].join('|') +
    ')',
  'g',
);

/** Entrada até o dia da compra mensal, depois dela, ou informada sem dar para saber ("antes do dia 20") */
export type AdmissionPeriod = 'early' | 'late' | 'unclear';

function periodOf({ limit, limitDay, day, dateDay }: Record<string, string | undefined>): AdmissionPeriod {
  if (limit === undefined) {
    const stated = day === 'primeiro' ? 1 : Number(day ?? dateDay);
    if (stated < 1 || stated > LAST_DAY_OF_MONTH) return 'unclear';
    return stated <= LAST_EARLY_DAY ? 'early' : 'late';
  }
  // Na dúvida, segue com o Claude: "antes do dia 20" pode ser dia 17, e "depois do dia 10" pode ser dia 12
  const lastPossibleDay = Number(limitDay);
  if (limit === 'depois' || limit === 'apos') {
    if (limitDay === undefined) return 'late';
    return lastPossibleDay >= LAST_EARLY_DAY && lastPossibleDay < LAST_DAY_OF_MONTH ? 'late' : 'unclear';
  }
  if (limitDay === undefined) return 'early';
  return lastPossibleDay <= (limit === 'antes' ? LAST_EARLY_DAY + 1 : LAST_EARLY_DAY) ? 'early' : 'unclear';
}

/** Quando a pessoa diz que entrou; undefined quando a mensagem não informa */
export function statedAdmission(message: string): AdmissionPeriod | undefined {
  const stated = [...normalizeText(message).matchAll(ADMISSION)].filter(({ groups }) => !groups?.negation);
  // Com mais de uma, vale a última: "não, entrei dia 20"
  const last = stated.at(-1)?.groups;
  return last && periodOf(last);
}

export interface Admission {
  period: AdmissionPeriod;
  /** Pergunta anterior que informou o dia; ausente quando ele está na própria mensagem */
  previousQuestion?: string;
}

/**
 * Admissão informada na mensagem ou, numa continuação, na pergunta anterior. O dia da mensagem atual vence o anterior.
 * Só volta mais de uma pergunta enquanto elas também forem continuação.
 */
export function findAdmission(
  message: string,
  previousQuestions: string[],
  isContinuation: boolean,
  topicKeywords: TopicKeywords,
): Admission | undefined {
  const stated = statedAdmission(message);
  if (stated) return { period: stated };
  let continues = isContinuation;
  for (const question of [...previousQuestions].reverse()) {
    if (!continues) return undefined;
    const previous = statedAdmission(question);
    if (previous) return { period: previous, previousQuestion: question };
    continues = hasFollowUpSignal(question, topicKeywords);
  }
  return undefined;
}

/** Outras perguntas sobre o vale, que os textos da admissão não respondem */
const OTHER_QUESTION = /\b(senha|pin|(segunda|2a?) via|operadora|bandeira|ferias|usar|uso)\b/;
const CARD = /\bcart(ao|oes)\b/;
/** "Quanto cai no cartão?" é sobre o valor, não sobre o cartão */
const AMOUNT = /\b(valor|cheio|integral|inteiro|completo|proporcional|saldo|cai|quanto (eu )?(recebo|vou receber|ganho))\b/;
const ADMISSION_WORDS = /\b(admissao|admitid[oa]s?)\b/g;

/** A pessoa disse quando entrou, mas pergunta outra coisa: o cartão, o plano de saúde, a PLR... */
export function asksAboutAnotherSubject(text: string, topicKeywords: TopicKeywords): boolean {
  if (OTHER_QUESTION.test(text) || (CARD.test(text) && !AMOUNT.test(text))) return true;
  // "Admitido" sozinho conta como assunto sem conteúdo na base; aqui ele é só o contexto da pergunta
  if (isUncoveredSubject(text.replace(ADMISSION_WORDS, ' '), topicKeywords)) return true;
  const topics = mentionedTopics(text, true, topicKeywords);
  return topics.length > 0 && !topics.includes(ADMISSION_ITEM_TOPIC);
}
