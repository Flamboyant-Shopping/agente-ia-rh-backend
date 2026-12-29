import type { TopicKeywords } from '../knowledge/topic-keywords.js';
import { PEOPLE_SUBJECTS, matchesAny } from './safety-lists.js';
import { normalizeText, looksLikeContent, tokenize } from './normalize.js';

// Sinais do contexto da conversa, usados pela busca da esteira e pelas camadas 6 e 7. Recebem o texto normalizado,
// menos os de continuação, que recebem a mensagem como foi escrita. Os que dependem dos temas recebem, por último, os
// termos da base com que a mensagem começou (context.knowledge.topicKeywords).

/** Tema das respostas que só conduzem a conversa: não geram lacuna nem contam para o transbordo */
export const CONVERSATION_FLOW_TOPIC = 'conducao';
export const OUT_OF_SCOPE_TOPIC = 'fora-de-escopo';
export const PERSONAL_DATA_TOPIC = 'dado-pessoal';

/** Temas que não geram lacuna e não contam para o transbordo */
export const INTERNAL_TOPICS = new Set([CONVERSATION_FLOW_TOPIC, OUT_OF_SCOPE_TOPIC, PERSONAL_DATA_TOPIC]);

const MAX_SHORT_WORDS = 4;

// Dados do próprio colaborador: a resposta aprovada precisa ser aplicada ao caso dele
const SPECIFIC_CASE =
  /\d|\b(no meu caso|meu caso|minha situacao|eu entrei|entrei|fui admitid[oa]|quanto eu|eu (recebo|receberia|vou receber))\b/;

export const FOLLOW_UP =
  /\b(nesse caso|neste caso|como (eu )?(falei|disse)|e se|e quanto|isso|disso|nisso|entao|dai)\b/;

// "E onde eu troco a senha?". Lê a mensagem como foi escrita: sem o acento, "É possível...?" pareceria começar com "e"
const STARTS_WITH_AND =
  /^\s*(?:mas\s+)?e\s+(?!(?:a[ií]|verdade|poss[ií]vel|obrigat[óo]ri[oa]|permitid[oa]|necess[áa]ri[oa])(?!\p{L}))/iu;

// Pronomes que apontam para algo dito antes
const PRONOUNS = /\b(isso|isto|disso|nisso|esse|essa|esses|essas|nesse|nessa|ele|ela|dele|dela|nele|nela|o mesmo|a mesma)\b/;

const CONVERSATION_FLOW = /\b(duvida|pergunta|questao|entendi|ok|certo|beleza)\b/;

/** Até 4 palavras significativas */
export function isShort(text: string): boolean {
  return tokenize(text).length <= MAX_SHORT_WORDS;
}

export function isSpecificCase(text: string): boolean {
  return SPECIFIC_CASE.test(text);
}

/** Sinal escrito de continuação ("nesse caso", "como falei", "e se", começo com "e"), fora de assunto sem conteúdo na base */
export function hasFollowUpSignal(message: string, topicKeywords: TopicKeywords): boolean {
  const text = normalizeText(message);
  return !isUncoveredSubject(text, topicKeywords) && (FOLLOW_UP.test(text) || STARTS_WITH_AND.test(message));
}

/**
 * A mensagem continua a anterior? Só então ela herda a pergunta, os itens e a última resposta (junção, reescrita e
 * camada 7). O começo com "e" e os pronomes só contam quando a busca da própria mensagem não achou tema.
 */
export function isFollowUp(message: string, hasOwnTopic: boolean, topicKeywords: TopicKeywords): boolean {
  const text = normalizeText(message);
  if (hasOwnTopic) return FOLLOW_UP.test(text) && !isUncoveredSubject(text, topicKeywords);
  return hasFollowUpSignal(message, topicKeywords) || (PRONOUNS.test(text) && !isUncoveredSubject(text, topicKeywords));
}

/** Só anuncia uma nova dúvida ou comenta ("queria tirar outra dúvida", "entendi") */
export function isConversationFlow(text: string): boolean {
  return isShort(text) && CONVERSATION_FLOW.test(text);
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Tira a saudação do começo da resposta ("Oi", "Olá", "Oi, Bruno!", "Olá Bruno,") e põe a primeira letra
 * do que sobra em maiúscula. Usada na camada 7 quando a conversa já começou.
 */
export function removeLeadingGreeting(text: string, name?: string): string {
  const namePattern = name ? `(?:,?\\s*${escapeRegex(name)})?` : '';
  const greeting = new RegExp(`^\\s*(?:oi+|ol[áa]|e a[íi]|bom dia|boa tarde|boa noite)(?!\\p{L})${namePattern}\\s*[!,.]*\\s*`, 'iu');
  const stripped = text.replace(greeting, '');
  if (stripped === text || stripped.trim() === '') return text;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/**
 * A pergunta cita o tema? Com topicName, só os termos daquele tema; sem ele, de qualquer tema da base.
 * Tema sem termos cadastrados não trava (devolve true).
 */
export function mentionsTopic(text: string, topicName: string | undefined, topicKeywords: TopicKeywords): boolean {
  const keywords = topicName ? topicKeywords.get(topicName) : [...topicKeywords.values()].flat();
  if (!keywords || (topicName && keywords.length === 0)) return true;
  const padded = ` ${text} `;
  return keywords.some((keyword) => padded.includes(` ${keyword} `));
}

// Termos que descrevem um atributo de qualquer benefício ("a operadora do vale", "o cartão do plano"):
// não contam para dizer que a pergunta cita mais de um tema
const GENERIC_KEYWORDS = new Set(['beneficio', 'cartao', 'operadora', 'seguradora']);

/** Temas da base (com termos cadastrados) que a pergunta cita; com withoutGeneric, só pelos termos próprios do tema */
export function mentionedTopics(text: string, withoutGeneric: boolean, topicKeywords: TopicKeywords): string[] {
  const padded = ` ${text} `;
  return [...topicKeywords]
    .filter(([, keywords]) =>
      keywords.some((keyword) => !(withoutGeneric && GENERIC_KEYWORDS.has(keyword)) && padded.includes(` ${keyword} `)),
    )
    .map(([name]) => name);
}

const CALCULATION_REQUEST = /\b(soma|somad[oa]s?|somar|total|junt[oa]s?|mais|diferenca)\b/;

/** Pergunta com 2 ou mais temas ou que pede conta/comparação: nunca recebe resposta pronta */
export function isCompoundQuestion(text: string, topicKeywords: TopicKeywords): boolean {
  return mentionedTopics(text, true, topicKeywords).length >= 2 || CALCULATION_REQUEST.test(text);
}

/**
 * Assunto de Pessoas reconhecido que não tem conteúdo na base (bônus, feriado, vale transporte...).
 * O termo do assunto sai antes de procurar o tema: "vale transporte" não conta como o tema do vale alimentação.
 */
export function isUncoveredSubject(text: string, topicKeywords: TopicKeywords): boolean {
  if (!matchesAny(text, PEOPLE_SUBJECTS)) return false;
  const withoutSubject = PEOPLE_SUBJECTS.reduce((rest, pattern) => rest.replace(new RegExp(pattern.source, 'g'), ' '), text);
  return mentionedTopics(withoutSubject, false, topicKeywords).length === 0;
}

const INCOMPLETE_REQUEST = /^(eu )?(quero|queria|gostaria de|preciso) (saber|entender)( agora)?$/;

/** "Quero saber", sem dizer o quê: não há o que procurar na base nem o que perguntar ao Claude */
export function isIncompleteRequest(text: string): boolean {
  return INCOMPLETE_REQUEST.test(text);
}

/** A mensagem tem um sentido identificável: pergunta de conteúdo, tema da base ou assunto de Pessoas */
export function hasMeaning(message: string, text: string, topicKeywords: TopicKeywords): boolean {
  if (isIncompleteRequest(text)) return false;
  return (
    looksLikeContent(message) ||
    mentionedTopics(text, false, topicKeywords).length > 0 ||
    matchesAny(text, PEOPLE_SUBJECTS)
  );
}

const BENEFITS_LIST =
  /\b((quais|que) (sao )?(os )?(meus )?beneficios|meus beneficios|(lista|relacao) (de|dos) (meus )?beneficios|o que (eu )?recebo da empresa|beneficios (que )?eu tenho)\b/;

/** "Quais benefícios eu tenho?" e variações, sem citar um tema específico */
export function isBenefitsList(text: string, topicKeywords: TopicKeywords): boolean {
  if (!BENEFITS_LIST.test(text)) return false;
  return mentionedTopics(text.replace(/\bbeneficios?\b/g, ' '), false, topicKeywords).length === 0;
}
