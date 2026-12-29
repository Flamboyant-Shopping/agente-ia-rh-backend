import { describe, expect, it } from 'vitest';
import { normalizeText } from '../src/pipeline/normalize.js';
import { isOwnVacationQuestion } from '../src/pipeline/vacation-question.js';

const recognizes = (message: string) => isOwnVacationQuestion(normalizeText(message));

describe('pergunta sobre as próprias férias', () => {
  it.each([
    'quantos dias de férias eu tenho?',
    'Quantos dias eu tenho de férias',
    'qual meu saldo de férias',
    'saldo de férias',
    'tenho férias pra tirar?',
    'tenho férias vencidas?',
    'quando vencem minhas férias',
    'quando minhas férias vão vencer?',
    'quantos dias já acumulei de férias',
    'minhas férias já estão marcadas?',
    'minhas férias foram aprovadas?',
    'quantos dias de férias eu tenho direito?',
    'tenho direito a quantos dias de férias?',
    'quantos dias de férias ainda me restam?',
    'quantos dias de férias eu já usei?',
    // Sem acento e com erros simples
    'QUANTOS DIAS DE FERIAS EU TENHO',
    'quantos dias de feiras eu tenho',
    'quantos dias de ferais eu tenho',
    'quanto dias de féria tenho',
    'qtos dias de ferias tenho',
    'qual meu sald de ferias',
    'qando vencem minhas ferias',
    'minhas ferias ja estao marcadss?',
  ])('reconhece "%s"', (message) => {
    expect(recognizes(message)).toBe(true);
  });

  it.each([
    'oi',
    'olá,',
    'bom dia!',
    'boa tarde,',
    'boa noite.',
    'por favor,',
    'por gentileza,',
    'queria saber',
    'eu queria saber',
    'gostaria de saber',
    'pode me dizer',
    'Oi, bom dia! Tudo bem? Você pode me dizer, por favor,',
  ])('aceita a cortesia "%s" antes e o agradecimento depois', (courtesy) => {
    expect(recognizes(`${courtesy} quantos dias de férias eu tenho? Obrigado!`)).toBe(true);
    expect(recognizes(`${courtesy} quando vencem minhas férias, por gentileza`)).toBe(true);
  });

  it('aceita "queria saber se"', () => {
    expect(recognizes('boa tarde, queria saber se tenho férias pra tirar')).toBe(true);
    expect(recognizes('gostaria de saber se minhas férias já estão marcadas, por favor')).toBe(true);
  });

  it.each([
    'recebo o vale nas férias?',
    'estou de férias, recebo o vale?',
    'posso vender férias?',
    'quando vendem minhas férias?',
    'posso dividir as férias?',
    'como funcionam as férias?',
    'quantos dias de férias a lei dá?',
    'quantos dias de férias a gente tem direito?',
    'o funcionário tem direito a quantos dias de férias?',
    // O "eu" da cortesia não diz de quem são as férias
    'eu queria saber quando vencem as férias',
    'eu gostaria de saber quantos dias de férias a gente tem',
    // Direito por ano é a regra geral (P42 da avaliação)
    'quantos dias de férias eu tenho direito por ano?',
    // Pergunta com outro assunto
    'quantos dias de férias eu tenho e o vale cai?',
    'tenho 20 dias de férias, recebo o vale?',
    'quanto recebo de férias?',
    'quantos dias faltam para minhas férias?',
    'quantos dias restam pra minhas férias?',
    'quantos dias de férias eu tenho, seu idiota?',
    'tem feriado quando?',
    'quantos dias eu tenho?',
    'férias',
    'oi',
    '',
  ])('não reconhece "%s"', (message) => {
    expect(recognizes(message)).toBe(false);
  });

  it.each([
    'quantos dias de férias o João tem?',
    'qual o saldo de férias do João?',
    'saldo de férias da Maria',
    'quando vencem as férias da minha colega?',
    'minhas férias e as do Farias já estão marcadas?',
    'quantos dias de férias o meu gestor tem?',
    'quantos dias de férias ele tem?',
    'quantos dias de férias minha equipe tem?',
  ])('não reconhece a pergunta sobre outra pessoa: "%s"', (message) => {
    expect(recognizes(message)).toBe(false);
  });
});
