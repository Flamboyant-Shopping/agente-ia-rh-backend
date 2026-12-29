import { matchesAny } from './safety-lists.js';
import { toKnownWord, withoutCourtesy } from './vacation-question.js';

// Reconhece o pedido para marcar ou mudar as próprias férias, sem IA e sem consultar o RM. A resposta é sempre a mesma, e
// a data que a pessoa escrever não é lida. Como em vacation-question.ts, todas as palavras precisam estar na lista fechada:
// um nome, "aviso", "vender" ou "quando" bastam para a mensagem seguir a esteira.

const VOCABULARY = new Set(
  [
    'eu me meu meus minha minhas o a os as um uma de do da dos das e em no na nos nas para pra pro ate que ja agora hoje',
    'quero queria gostaria preciso posso pode como onde faco ferias',
    'tirar marcar agendar remarcar reagendar mudar alterar trocar marco agendo remarco reagendo mudo altero',
    'data datas dia dias semana semanas mes meses ano proximo proxima vem partir comeco inicio meio fim final',
    'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro',
  ]
    .join(' ')
    .split(' '),
);
const NUMBER = /^\d+$/;

const CORRECTABLE = ['ferias', 'minhas', 'quero', 'marcar', 'remarcar', 'agendar'];

const REQUESTS: RegExp[] = [
  /\b(marcar|agendar|remarcar|reagendar)\b/,
  /\b(mudar|alterar|trocar) ((a|as|minha|minhas) )*datas?\b/,
  /\b(mudar|alterar)\b.*\bferias\b/,
  // "Posso tirar férias em janeiro?" é sobre a regra, e fica de fora
  /\b(quero|queria|gostaria|preciso) (de )?tirar\b/,
  // "Marco" só é o verbo depois de "como" ou "onde": em "férias em março", é o mês
  /\b(como|onde) (eu )?(marco|agendo|remarco|reagendo|mudo|altero)\b/,
];

const NOT_REQUESTS: RegExp[] = [
  // "As férias do Marco": a pessoa, e não o mês
  /\b(o|do|pro) marco\b/,
  // "Pode marcar férias em dezembro?" pergunta a regra; "pode marcar minhas férias?" é um pedido
  /\bpode\b(?!.*\bminhas\b)/,
];

/**
 * Recebe o texto normalizado (normalize.ts). Logo depois de uma resposta sobre férias, o pedido não precisa citá-las:
 * "quero marcar", "marcar agora".
 */
export function isVacationBooking(text: string, afterVacationReply: boolean): boolean {
  const words = withoutCourtesy(text)
    .split(' ')
    .map((word) => (NUMBER.test(word) ? word : toKnownWord(word, VOCABULARY, CORRECTABLE)));
  if (words.includes(undefined) || !(afterVacationReply || words.includes('ferias'))) return false;
  const request = words.join(' ');
  return matchesAny(request, REQUESTS) && !matchesAny(request, NOT_REQUESTS);
}
