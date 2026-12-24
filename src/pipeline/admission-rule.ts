import { hasFollowUpSignal, isUncoveredSubject, mentionedTopics } from './conversation.js';
import { normalizeText } from './normalize.js';

// REGRA PROVISÓRIA (pendência L-16, com o RH): quem entrou até o dia da compra mensal recebe um texto fixo
// (messages.earlyAdmission), sem chamar o Claude, que aplicava a regra de quem entrou depois.
// Quando o RH confirmar, a troca é feita aqui e no texto. Usada na busca (pipeline.ts) e nas camadas 6 e 7.

/** Último dia que conta como entrada antes da compra mensal, ou perto dela */
const LAST_EARLY_DAY = 15;
/** O texto fixo só sai quando a busca encontra este item */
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

function isEarly({ limit, limitDay, day, dateDay }: Record<string, string | undefined>): boolean {
  if (limit === undefined) return (day === 'primeiro' ? 1 : Number(day ?? dateDay)) <= LAST_EARLY_DAY;
  if (limit === 'depois' || limit === 'apos') return false;
  if (limitDay === undefined) return true;
  // "Antes do dia 20" pode ser dia 17: na dúvida, fica como hoje
  return Number(limitDay) <= (limit === 'antes' ? LAST_EARLY_DAY + 1 : LAST_EARLY_DAY);
}

/** A mensagem diz que a pessoa entrou até o dia limite? undefined quando ela não diz quando entrou */
export function statedEarlyAdmission(message: string): boolean | undefined {
  const stated = [...normalizeText(message).matchAll(ADMISSION)].filter(({ groups }) => !groups?.negation);
  // Com mais de uma, vale a última: "não, entrei dia 20"
  const last = stated.at(-1)?.groups;
  return last && isEarly(last);
}

export interface Admission {
  isEarly: boolean;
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
): Admission | undefined {
  const stated = statedEarlyAdmission(message);
  if (stated !== undefined) return { isEarly: stated };
  let continues = isContinuation;
  for (const question of [...previousQuestions].reverse()) {
    if (!continues) return undefined;
    const previous = statedEarlyAdmission(question);
    if (previous !== undefined) return { isEarly: previous, previousQuestion: question };
    continues = hasFollowUpSignal(question);
  }
  return undefined;
}

/** Outras perguntas sobre o vale, que o texto da admissão não responde */
const OTHER_QUESTION = /\b(senha|pin|(segunda|2a?) via|operadora|bandeira|ferias|usar|uso)\b/;
const CARD = /\bcart(ao|oes)\b/;
/** "Quanto cai no cartão?" é sobre o valor, não sobre o cartão */
const AMOUNT = /\b(valor|cheio|integral|inteiro|completo|proporcional|saldo|cai|quanto (eu )?(recebo|vou receber|ganho))\b/;
const ADMISSION_WORDS = /\b(admissao|admitid[oa]s?)\b/g;

/** A pessoa disse quando entrou, mas pergunta outra coisa: o cartão, o plano de saúde, a PLR... */
export function asksAboutAnotherSubject(text: string): boolean {
  if (OTHER_QUESTION.test(text) || (CARD.test(text) && !AMOUNT.test(text))) return true;
  // "Admitido" sozinho conta como assunto sem conteúdo na base; aqui ele é só o contexto da pergunta
  if (isUncoveredSubject(text.replace(ADMISSION_WORDS, ' '))) return true;
  const topics = mentionedTopics(text, true);
  return topics.length > 0 && !topics.includes(ADMISSION_ITEM_TOPIC);
}
