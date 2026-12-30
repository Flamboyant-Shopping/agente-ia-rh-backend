import { describe, expect, it } from 'vitest';
import { findAllowanceChoice, findOwnBenefitQuestion, type BenefitQuestion } from '../src/pipeline/benefit-question.js';
import { normalizeText } from '../src/pipeline/normalize.js';
import { isOwnVacationQuestion } from '../src/pipeline/vacation-question.js';

const questionOf = (message: string) => findOwnBenefitQuestion(normalizeText(message));
const choiceOf = (message: string) => findAllowanceChoice(normalizeText(message));
const withoutAccents = (message: string) => message.normalize('NFD').replace(/\p{M}/gu, '');

describe('pergunta sobre os próprios benefícios', () => {
  it.each<[BenefitQuestion, string]>([
    [['food'], 'quanto é o meu vale alimentação?'],
    [['food'], 'quanto eu ganho de vale alimentação?'],
    [['food'], 'qto eu recebo de vale alimentaçao'],
    [['food'], 'qual o valor do meu vale alimentção?'],
    [['meal'], 'quanto é o meu vale refeição?'],
    [['meal'], 'quanto eu recebo de vale refeição?'],
    [['meal'], 'quanto eu ganho de vale refeição por mês?'],
    [['meal'], 'quanto é o meu VR?'],
    [['food', 'meal'], 'quanto é o meu vale alimentação e refeição?'],
    [['food', 'meal'], 'quanto eu recebo de ticket?'],
    [['food', 'meal'], 'como está dividido o meu vale?'],
    [['food', 'meal'], 'qual a divisão do meu vale?'],
    ['which-allowance', 'qual é o valor do meu vale?'],
    ['which-allowance', 'quanto é o meu vale?'],
    ['which-allowance', 'quanto eu recebo de vale por mês?'],
    ['which-allowance', 'Oi, bom dia! Queria saber quanto é o meu vale, por favor'],
    ['which-allowance', 'meu vale'],
    ['which-allowance', 'o meu vale'],
    ['which-allowance', 'quero ver o meu vale'],
    ['which-allowance', 'Bom dia! Meu vale, por favor'],
    [['food', 'meal', 'transport'], 'Qual vale eu tenho?'],
    [['food', 'meal', 'transport'], 'quais vales eu recebo?'],
    [['food', 'meal', 'transport'], 'quais são os meus vales?'],
    ['all', 'quais são os meus benefícios?'],
    ['all', 'Quais benefícios eu tenho?'],
    ['all', 'qual é o valor dos meus benefícios?'],
    ['all', 'qual é o valor total dos meus benefícios?'],
    ['all', 'Oi, queria saber quais são os meus beneficos'],
    [['transport'], 'quanto é o meu vale transporte?'],
    [['transport'], 'quanto desconta do meu vale transporte?'],
    [['transport'], 'quanto eu recebo de vale transporte?'],
    [['transport'], 'qual o valor do desconto do meu VT?'],
    [['dental'], 'quanto eu pago no plano odontológico?'],
    [['dental'], 'quanto desconta do meu plano odontológico?'],
    [['dental'], 'quanto eu pago de plano odontológico dos meus dependentes?'],
    [['attendance'], 'recebi assiduidade?'],
    [['attendance'], 'quanto recebi de assiduidade?'],
    [['life-insurance'], 'eu tenho seguro de vida?'],
    [['life-insurance'], 'tenho seguro de vida?'],
    // O valor nunca é mostrado, mas a pergunta é reconhecida
    ['life-insurance-amount', 'quanto eu pago de seguro de vida?'],
    ['life-insurance-amount', 'qual é o valor do meu seguro de vida?'],
    ['life-insurance-amount', 'Qual foi o desconto do seguro de vida no meu último salário?'],
    ['life-insurance-amount', 'Qual foi o desconto do segura de vida no meu último salário?'],
  ])('%j: "%s", com e sem acento', (question, message) => {
    expect(questionOf(message)).toEqual(question);
    expect(questionOf(withoutAccents(message))).toEqual(question);
    expect(isOwnVacationQuestion(normalizeText(message))).toBe(false);
  });

  it.each([
    // Do pedido
    'qual o valor do vale?',
    'quando cai o meu vale?',
    'qual a operadora do meu vale?',
    'se eu faltar, desconta do meu vale?',
    'qual o saldo do meu cartão?',
    // Regra geral
    'tenho direito a plano odontológico?',
    'eu tenho direito a seguro de vida?',
    'como funciona a assiduidade?',
    'quanto é a assiduidade?',
    'quanto a empresa desconta de vale transporte?',
    'quanto é pago de vale transporte?',
    'quando eu recebo o vale?',
    'quando recebi o vale?',
    'quanto desconta do meu vale se eu faltar?',
    'quanto eu recebo de vale no primeiro mês?',
    'quanto eu recebo de vale nas férias?',
    // O "eu" da cortesia não diz de quem é o vale
    'eu queria saber o valor do vale',
    // Saldo do cartão
    'quanto eu tenho no vale?',
    'qual o saldo do meu vale?',
    // Plano de saúde e outros dados
    'quanto eu pago no plano de saúde?',
    'quanto desconta do meu plano?',
    'quanto eu pago de plano de saúde e odontológico?',
    'qual o valor do meu salário?',
    'quanto eu recebo?',
    // Outra pessoa
    'quanto o João recebe de vale?',
    'quanto é o vale do meu colega?',
    'quanto ela recebe de vale refeição?',
    'recebeu assiduidade?',
    'meu chefe recebe quanto de vale?',
    'minha esposa tem seguro de vida?',
    // Seguro de vida: regra geral e outra pessoa
    'qual é o valor do seguro de vida?',
    'como funciona o seguro de vida?',
    'quanto o João paga de seguro de vida?',
    'qual foi o desconto do seguro de vida do meu colega?',
    // Mista
    'qual o valor do meu vale e do meu vale transporte e do meu salário?',
    // Lista de vales e de benefícios: regra geral, outra pessoa e o singular, que costuma ser o vale
    'quais benefícios a empresa oferece?',
    'quais são os benefícios?',
    'quais benefícios eu tenho direito?',
    'quais são os benefícios do João?',
    'qual o valor do meu benefício?',
    'quais vales a empresa paga?',
    'quais vales eu tenho direito?',
    'qual vale o João recebe?',
    'qual o valor do vale que eu tenho?',
    'perdi o meu vale',
    'é sobre o meu vale',
    // Respostas curtas: só valem logo depois de "qual vale?"
    'vale',
    'alimentação',
    'vt',
    'os dois',
    'oi',
    '',
  ])('não reconhece "%s", com e sem acento', (message) => {
    expect(questionOf(message)).toBeUndefined();
    expect(questionOf(withoutAccents(message))).toBeUndefined();
  });
});

describe('resposta curta a "qual vale?"', () => {
  it.each<[BenefitQuestion, string]>([
    [['food'], 'alimentação'],
    [['food'], 'o de alimentação'],
    [['food'], 'Oi! Alimentação, por favor'],
    [['food'], 'quero saber o de alimentção'],
    [['food'], 'mercado'],
    [['food'], 'supermercado'],
    [['food'], 'vale alimentação'],
    [['meal'], 'refeição'],
    [['meal'], 'o de refeição, obrigado'],
    [['meal'], 'restaurante'],
    [['transport'], 'transporte'],
    [['transport'], 'e o transporte?'],
    [['transport'], 'VT'],
    [['transport'], 'ônibus'],
    [['food', 'meal'], 'alimentação e refeição'],
    [['food', 'meal'], 'os dois'],
    [['food', 'transport'], 'alimentação e transporte'],
    [['food', 'meal', 'transport'], 'todos'],
    [['food', 'meal', 'transport'], 'os três, por favor'],
    ['which-allowance', 'vale'],
    ['which-allowance', 'meu vale'],
    ['which-allowance', 'o meu vale, por favor'],
  ])('%j: "%s", com e sem acento', (question, message) => {
    expect(choiceOf(message)).toEqual(question);
    expect(choiceOf(withoutAccents(message))).toEqual(question);
  });

  it.each([
    'sim',
    '2',
    'marcado',
    'quando cai o transporte?',
    'transporte do João',
    'qual a operadora do vale?',
    'quantos dias de férias eu tenho?',
    'quanto eu pago no plano odontológico?',
    '',
  ])('"%s" não é uma escolha', (message) => {
    expect(choiceOf(message)).toBeUndefined();
  });
});
