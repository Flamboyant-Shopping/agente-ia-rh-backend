import { describe, expect, it } from 'vitest';
import { normalizeText } from '../src/pipeline/normalize.js';
import { isVacationBooking } from '../src/pipeline/vacation-booking.js';
import { isOwnVacationQuestion } from '../src/pipeline/vacation-question.js';

const recognizes = (message: string, afterVacationReply = false) =>
  isVacationBooking(normalizeText(message), afterVacationReply);
const withoutAccents = (message: string) => message.normalize('NFD').replace(/\p{M}/gu, '');

describe('pedido para marcar férias', () => {
  it.each([
    'quero marcar as minhas férias',
    'marcar férias',
    'Marcar as minhas férias',
    'como marco minhas férias?',
    'como faço para marcar minhas férias?',
    'quero agendar minhas férias',
    'quero remarcar as férias',
    'quero mudar a data das minhas férias',
    'quero trocar a data das minhas férias',
    // Com data
    'quero marcar minhas férias para janeiro',
    'quero marcar minhas férias em março',
    'quero marcar minhas férias para o dia 10 de março',
    'marcar férias de 10/03/2027 a 30/03/2027',
    'quero marcar 20 dias de férias no mês que vem',
    'quero agendar minhas férias para a próxima semana',
    'quero tirar férias em janeiro',
    'gostaria de tirar minhas férias em julho',
    'pode marcar minhas férias?',
    'posso marcar férias?',
    // Com cortesias e erros simples
    'Oi, bom dia! Queria saber como marco minhas férias, por favor',
    'quero macar minhas feiras',
  ])('reconhece "%s", com e sem acento', (message) => {
    expect(recognizes(message)).toBe(true);
    expect(recognizes(withoutAccents(message))).toBe(true);
    // As duas listas não disputam a mesma mensagem
    expect(isOwnVacationQuestion(normalizeText(message))).toBe(false);
  });

  it.each(['marcar', 'quero marcar', 'marcar agora', 'Marcar agora!', 'quero marcar para janeiro', 'mudar a data'])(
    '"%s" só vale logo depois de uma resposta sobre férias',
    (message) => {
      expect(recognizes(message, true)).toBe(true);
      expect(recognizes(message)).toBe(false);
    },
  );

  it.each([
    'quero marcar as férias do João',
    'quero marcar as férias do Marco',
    'quero marcar as férias do Marçal',
    'ele quer marcar férias',
    'quero marcar as férias da minha equipe',
    'posso marcar férias no aviso prévio?',
    'quando posso marcar férias?',
    'posso tirar férias em janeiro?',
    'pode marcar férias em dezembro?',
    'quantos dias de férias posso marcar?',
    'pode marcar as férias do João?',
    'não quero marcar férias',
    'quero marcar férias e saber do vale',
    'quero trocar as férias por dinheiro',
    'quero marcar uma consulta',
    'minhas férias em março',
    'férias',
    'oi',
    '',
  ])('não reconhece "%s", nem depois de uma resposta sobre férias', (message) => {
    expect(recognizes(message)).toBe(false);
    expect(recognizes(message, true)).toBe(false);
  });

  it.each(['tenho férias pra marcar?', 'tenho férias pra tirar?', 'minhas férias já estão marcadas?'])('"%s" continua sendo pergunta', (message) => {
    expect(recognizes(message, true)).toBe(false);
    expect(isOwnVacationQuestion(normalizeText(message))).toBe(true);
  });
});
