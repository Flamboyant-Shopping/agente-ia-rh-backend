import { describe, expect, it } from 'vitest';
import { findOwnBenefitQuestion } from '../src/pipeline/benefit-question.js';
import { messages } from '../src/pipeline/messages.js';
import { normalizeText } from '../src/pipeline/normalize.js';
import {
  findOwnPaymentQuestion,
  findUnrecognizedPayment,
  seemsAboutAnotherPerson,
  type PaymentQuestion,
  type SuggestedPayment,
} from '../src/pipeline/payment-question.js';
import { isOwnVacationQuestion } from '../src/pipeline/vacation-question.js';

const questionOf = (message: string) => findOwnPaymentQuestion(normalizeText(message));
const unrecognizedOf = (message: string) => findUnrecognizedPayment(normalizeText(message));
const withoutAccents = (message: string) => message.normalize('NFD').replace(/\p{M}/gu, '');

describe('pergunta sobre o próprio pagamento e cadastro', () => {
  it.each<[PaymentQuestion, string]>([
    ['salary', 'qual é o meu salário?'],
    ['salary', 'quanto eu ganho?'],
    ['salary', 'quanto eu recebo?'],
    ['salary', 'qto eu ganho por mês?'],
    ['salary', 'Você sabe informar o valor do meu salário?'],
    ['salary', 'Oi, bom dia! Queria saber qual é o meu salario, por favor'],
    ['salary', 'qual o valor do meu slario?'],
    ['salary', 'quero ver o meu salário'],
    ['last-payment', 'quanto eu recebi no último pagamento?'],
    ['last-payment', 'quanto caiu do meu salário?'],
    ['last-payment', 'quanto eu recebi?'],
    ['last-payment', 'quanto caiu na minha conta?'],
    ['last-payment', 'qual foi o valor do meu último pagamento?'],
    ['last-payment', 'qual é o meu salário líquido?'],
    ['inss', 'quanto desconta de INSS do meu salário?'],
    ['inss', 'quanto eu pago de INSS?'],
    ['inss', 'qual é o valor do meu INSS?'],
    ['income-tax', 'qual é o valor do meu imposto de renda?'],
    ['income-tax', 'quanto desconta de imposto de renda do meu salário?'],
    ['income-tax', 'quanto eu paguei de IR?'],
    ['fgts', 'qual é o valor do meu FGTS mensal?'],
    ['fgts', 'quanto a empresa deposita no meu FGTS?'],
    ['fgts', 'quanto desconta de FGTS do meu salário?'],
    ['fgts-balance', 'qual é o saldo do meu FGTS?'],
    ['fgts-balance', 'qual o saldo do FGTS?'],
    ['fgts-balance', 'quanto eu tenho de FGTS?'],
    ['payment-date', 'quando cai o meu salário?'],
    ['payment-date', 'que dia eu recebo?'],
    ['payment-date', 'meu salário cai quando?'],
    ['payment-date', 'qdo eu recebo?'],
    ['payment-date', 'quando vou receber o meu salário?'],
    ['bank', 'em qual banco eu recebo?'],
    ['bank', 'qual é o banco do meu salário?'],
    ['bank-account', 'qual é a minha conta?'],
    ['bank-account', 'qual é a minha agência e a minha conta?'],
    ['bank-account', 'em qual conta eu recebo?'],
    ['tenure', 'há quanto tempo eu trabalho aqui?'],
    ['tenure', 'quando eu fui admitido?'],
    ['tenure', 'quando fui admitida?'],
    ['tenure', 'qual é a data da minha admissão?'],
    ['tenure', 'quanto tempo eu tenho de empresa?'],
    ['tenure', 'qual é o meu tempo de serviço?'],
    ['thirteenth-salary', 'quanto eu recebi de 13º?'],
    ['thirteenth-salary', 'quanto eu recebi de 13?'],
    ['thirteenth-salary', 'quanto vou receber de 13º?'],
    ['thirteenth-salary', 'quanto vou receber de décimo terceiro?'],
    ['thirteenth-salary', 'quando sai o meu 13º?'],
    ['thirteenth-salary', 'quando sai o meu 13o salário?'],
    ['thirteenth-salary', 'que dia cai o meu décimo terceiro salário?'],
    ['thirteenth-salary', 'já caiu a segunda parcela do meu 13º?'],
    ['thirteenth-salary', 'quando cai a 2ª parcela do meu 13º?'],
    ['thirteenth-salary', 'qual foi o valor da primeira e da segunda parcela do meu 13º?'],
    ['thirteenth-salary', 'bom dia, queria saber qual é o valor do meu 13º, por favor'],
    ['thirteenth-salary', 'quero ver o meu 13º'],
    // Sem a primeira pessoa, só a frase inteira
    ['thirteenth-salary', 'quando sai o 13º?'],
    ['thirteenth-salary', 'quando cai o 13º?'],
    ['thirteenth-salary', 'quando sai o 13º salário?'],
    ['thirteenth-salary', 'bom dia, quando vai cair o décimo terceiro?'],
  ])('%s: "%s", com e sem acento', (question, message) => {
    for (const written of [message, withoutAccents(message)]) {
      expect(questionOf(written)).toBe(question);
      expect(isOwnVacationQuestion(normalizeText(written))).toBe(false);
      expect(findOwnBenefitQuestion(normalizeText(written))).toBeUndefined();
    }
  });

  it.each([
    // Regra geral
    'como é calculado o INSS?',
    'quanto é o INSS?',
    'qual é o salário mínimo?',
    'quando cai o salário?',
    'quanto tempo eu trabalho por dia?',
    'como funciona o FGTS?',
    // Outra pessoa
    'qual é o salário do João?',
    'quanto o João ganha?',
    'quanto ela recebe?',
    'há quanto tempo trabalha aqui?',
    'quando o João foi admitido?',
    'qual é o salário do meu gestor?',
    // Outros assuntos
    // 13º: regra geral, outra pessoa, outro ano, junto com outro assunto e o dia 13
    'e quando sai o 13º?',
    'quando cai a segunda parcela do décimo terceiro?',
    'como é calculado o meu 13º?',
    'tenho direito ao 13º?',
    'quanto o João recebeu de 13º?',
    'quando sai o 13º da Maria?',
    'quanto eu recebi de 13º em 2024?',
    'quanto desconta de INSS do meu 13º?',
    'qual é o meu salário e o meu 13º?',
    'quanto eu recebi no dia 13?',
    'quanto eu recebo de férias?',
    'quanto eu ganho nas férias?',
    'quanto eu recebo na rescisão?',
    'quanto desconta do empréstimo do meu salário?',
    'quero ver o meu holerite',
    'qual é o saldo do meu banco de horas?',
    'qual é o meu horário?',
    'quanto eu ganho de vale refeição?',
    'quanto eu ganho de hora extra?',
    // Continuação da pergunta anterior, que pode ser sobre o vale
    'e quando eu recebo?',
    'quando vou receber?',
    // Mais de um assunto
    'qual é o meu salário e o meu INSS?',
    'qual é o valor do meu salário e do meu FGTS?',
    // "Entrei" com outro sentido
    'entrei no dia 10, quanto eu recebo?',
    'quando eu entrei de férias?',
    'oi',
    '',
  ])('não reconhece "%s", com e sem acento', (message) => {
    expect(questionOf(message)).toBeUndefined();
    expect(questionOf(withoutAccents(message))).toBeUndefined();
  });
});

describe('pergunta que cita o assunto e não foi reconhecida', () => {
  it.each<[SuggestedPayment, string]>([
    ['thirteenth-salary', 'quando sai o 13º da Maria?'],
    ['thirteenth-salary', 'quando cai a segunda parcela do décimo terceiro?'],
    ['thirteenth-salary', 'quanto o João recebeu de 13º?'],
    ['thirteenth-salary', 'como funciona o décimo terceiro?'],
    ['salary', 'qual é o salário do João?'],
    ['salary', 'qual é o salário do meu gestor?'],
    ['salary', 'quanto eu ganho na loja?'],
    ['last-payment', 'qual foi o pagamento do João?'],
    ['last-payment', 'quais são os meus descontos?'],
    ['inss', 'quanto o João paga de INSS?'],
    ['inss', 'você pode me dizer o INSS do João?'],
    ['income-tax', 'qual é o imposto de renda da Maria?'],
    ['fgts', 'qual é o FGTS do João?'],
    ['payment-date', 'quando cai o salário?'],
    ['payment-date', 'qual é o dia do pagamento?'],
    ['bank', 'em qual banco cai o salário do João?'],
  ])('%s: "%s", com e sem acento', (subject, message) => {
    expect(questionOf(message)).toBeUndefined();
    expect(unrecognizedOf(message)).toBe(subject);
    expect(unrecognizedOf(withoutAccents(message))).toBe(subject);
  });

  it.each([
    'como é calculado o INSS?',
    'como funciona o FGTS?',
    'posso sacar o FGTS?',
    'o meu pagamento não caiu',
    'tenho uma dúvida sobre o pagamento',
    'e quando cai o pagamento?',
    'tenho direito ao 13º?',
    'quero ver o meu holerite',
    'posso pedir adiantamento do salário?',
    'qual é o desconto do empréstimo no meu salário?',
    'qual é o valor do pagamento das férias?',
    'qual é o meu horário?',
    'cadê o meu pagamento, seu idiota?',
    'como funciona a PLR?',
    'quanto o João ganha?',
    'oi',
  ])('"%s" tem outro caminho', (message) => {
    expect(unrecognizedOf(message)).toBeUndefined();
    expect(unrecognizedOf(withoutAccents(message))).toBeUndefined();
  });

  it.each([
    [true, 'qual é o salário do João?'],
    [true, 'eu queria saber o salário do João'],
    [true, 'quanto o João recebeu de 13º?'],
    [true, 'qual é o imposto de renda da Maria?'],
    [true, 'qual é o salário do meu gestor?'],
    [true, 'qual é o salário da minha esposa?'],
    [true, 'quando cai o salário dela?'],
    [false, 'quanto eu ganho na loja?'],
    [false, 'quanto o meu salário rendeu?'],
    [false, 'o que veio a mais no meu pagamento?'],
    [false, 'quais são os meus descontos?'],
    [false, 'quando cai o salário?'],
    [false, 'como funciona o décimo terceiro?'],
  ])('parece ser sobre outra pessoa (%s): "%s"', (expected, message) => {
    expect(seemsAboutAnotherPerson(normalizeText(message))).toBe(expected);
    expect(seemsAboutAnotherPerson(normalizeText(withoutAccents(message)))).toBe(expected);
  });

  it('as perguntas sugeridas a quem não foi entendido são reconhecidas', () => {
    const text = messages.unclearPayment('Ana');
    expect(text).toBe(
      'Ana, não entendi bem o que você quer ver. Você pode perguntar, por exemplo: "quanto eu recebi no último pagamento?" ou "qual é o meu salário?" Se preferir, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para falar com você.',
    );
    const suggested = [...text.matchAll(/"([^"]+\?)"/g)].map(([, question]) => questionOf(question));
    expect(suggested).toEqual(['last-payment', 'salary']);
  });

  it('a pergunta sugerida em cada texto é reconhecida, no assunto certo', () => {
    const subjects = [
      'salary', 'last-payment', 'inss', 'income-tax', 'fgts', 'payment-date', 'bank', 'thirteenth-salary',
    ] as const;
    for (const subject of subjects) {
      const [, suggested] = /pergunte: "([^"]+)"$/.exec(messages.ownDataOnly(subject, 'Ana'))!;
      expect(questionOf(suggested)).toBe(subject);
    }
    expect(messages.ownDataOnly('salary', 'Ana')).toBe(
      'Ana, por segurança, eu só mostro os seus próprios dados. Para ver o seu salário, pergunte: "qual é o meu salário?"',
    );
  });
});
