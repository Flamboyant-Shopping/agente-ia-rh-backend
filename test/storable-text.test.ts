import { describe, expect, it } from 'vitest';
import { findEmployee } from '../src/data/loader.js';
import { cleanText, toStorablePendingQuestion, toStorableText } from '../src/security/storable-text.js';

// Texto que vai para o banco. Bruno (fictício): nascimento 12/03/1990, dígitos do CPF 123

const bruno = findEmployee('bruno')!;

describe('texto do colaborador para gravar', () => {
  it('CPF, telefone e data de terceiros saem mascarados', () => {
    expect(toStorableText('meu telefone é (62) 99999-8888', bruno)).toBe('meu telefone é [TELEFONE]');
    expect(toStorableText('o cpf dele é 456.789.012-34', bruno)).toBe('o cpf dele é [CPF]');
    expect(toStorableText('entrei em 10/02/2024', bruno)).toBe('entrei em [DATA]');
  });

  it.each([
    '12/03/1990, 123',
    'é 12-3-90',
    '12031990',
    'faço anos em 12 de março',
    'nasci em outro estado',
    'os dígitos são 123',
    'meu cpf é 123.456.789-09',
    '12345678909',
    // Confirmação errada também não é gravada
    '13/04/1991, 999',
  ])('dado de confirmação não é gravado, nem mascarado: %s', (text) => {
    expect(toStorableText(text, bruno)).toBeUndefined();
  });

  it('pergunta comum com valor ou fração continua gravada', () => {
    for (const text of ['o vale é de R$ 600?', 'posso vender 1/3 das férias?', 'entrei dia 10, quanto recebo?']) {
      expect(toStorableText(text, bruno)).toBe(text);
    }
  });

  it('antes da confirmação, a regra é mais rígida', () => {
    for (const text of ['13 de março de 1991', '999', 'meu cpf começa com nove']) {
      expect(toStorablePendingQuestion(text, bruno)).toBeUndefined();
    }
    expect(toStorablePendingQuestion('qual o valor do vale?', bruno)).toBe('qual o valor do vale?');
  });

  it('tira o que o PostgreSQL recusa e mantém os emojis', () => {
    expect(cleanText('a\u0000b \ud83d 😀')).toBe('ab \ufffd 😀');
  });
});
