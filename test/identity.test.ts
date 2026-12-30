import { describe, expect, it } from 'vitest';
import type { Employee, RegisteredEmployee } from '../src/domain/types.js';
import { hasIdentitySecret, opaqueId, requireIdentitySecret } from '../src/security/identity.js';
import {
  NAME_MARK,
  normalizeNameMark,
  restoreOwnName,
  withNameMark,
  withOwnName,
  withoutOwnName,
} from '../src/security/own-name.js';
import { toStorableReply, toStorableText } from '../src/security/storable-text.js';

// O que fica gravado no lugar do telefone, da pessoa e do nome que vieram do RM. Todos os dados são fictícios

const ERIKA: RegisteredEmployee = {
  id: 'a'.repeat(64),
  nome: 'ÉRIKA ROSA DE TESTE',
  primeiroNome: 'Érika',
  telefone: '+55 62 90000-0002',
  cadastrado: true,
  cargo: '',
  area: '',
  unidade: '',
  confirmacao: { nascimento: '20/06/1988', digitosCpf: '654' },
  ficticio: true,
  isFromRm: true,
};
const FROM_LIST: Employee = { ...ERIKA, isFromRm: undefined };
const PENDING: Employee = {
  id: ERIKA.id, nome: '', telefone: ERIKA.telefone, cadastrado: false, ficticio: true, isPending: true,
};

describe('IDENTITY_SECRET', () => {
  it('exige 32 caracteres, e o erro diz o nome da variável sem mostrar o valor', () => {
    const short = 'chave-curta-ficticia';
    for (const secret of ['', ' '.repeat(40), short, 'x'.repeat(31)]) {
      expect(() => requireIdentitySecret(secret)).toThrow(/^IDENTITY_SECRET: obrigatória/);
    }
    expect(() => requireIdentitySecret(short)).not.toThrow(short);
    expect(requireIdentitySecret('x'.repeat(32))).toBe('x'.repeat(32));
    expect(hasIdentitySecret()).toBe(true);
  });

  it('o identificador é estável, não mostra o valor e é diferente para telefone e pessoa', () => {
    const phone = opaqueId('phone', '6200000001');
    expect(phone).toMatch(/^[0-9a-f]{64}$/);
    expect(opaqueId('phone', '6200000001')).toBe(phone);
    expect(opaqueId('phone', '6200000002')).not.toBe(phone);
    expect(opaqueId('person', '6200000001')).not.toBe(phone);
  });
});

describe('nome que veio do RM', () => {
  it.each([
    ['Obrigado, Érika! Dados confirmados.', `Obrigado, ${NAME_MARK}! Dados confirmados.`],
    ['aqui é a erika', `aqui é a ${NAME_MARK}`],
    ['sou a ERIKA ROSA DE TESTE, tudo bem?', `sou a ${NAME_MARK}, tudo bem?`],
    ['Érika, veja com a Érika Rosa', `${NAME_MARK}, veja com a ${NAME_MARK}`],
    // Só o nome inteiro, e o sobrenome só depois dele
    ['Erikas e a cor rosa', 'Erikas e a cor rosa'],
    ['um teste do vale', 'um teste do vale'],
  ])('%s', (text, expected) => {
    expect(withoutOwnName(text, ERIKA)).toBe(expected);
  });

  it('volta como o primeiro nome', () => {
    expect(withOwnName(withoutOwnName('Claro, Érika Rosa!', ERIKA), ERIKA)).toBe('Claro, Érika!');
  });

  it('quem não veio do RM ou não confirmou os dados fica como está', () => {
    for (const employee of [FROM_LIST, PENDING]) {
      expect(withoutOwnName('Olá, Érika!', employee)).toBe('Olá, Érika!');
      expect(withOwnName(NAME_MARK, employee)).toBe(NAME_MARK);
    }
  });

  it('o texto do bot e o da pessoa são gravados sem ele', () => {
    expect(toStorableReply('Olá, Érika!', ERIKA)).toBe(`Olá, ${NAME_MARK}!`);
    expect(toStorableText('sou a Érika, meu telefone é 62 90000-0002', ERIKA)).not.toMatch(/Érika|90000/);
  });
});

describe('marca do nome no texto do Claude', () => {
  it('o nome sai de todo texto, também o dos perfis da lista fictícia', () => {
    expect(withNameMark('Olá, Érika Rosa! A erika perguntou.', ERIKA)).toBe(`Olá, ${NAME_MARK}! A ${NAME_MARK} perguntou.`);
  });

  it.each([
    '[NOME]', '[Nome]', '[nome]', '[ NOME ]', '[[NOME]]', '{NOME}', '<nome>', '(NOME)', '(Nome)', '**[NOME]**', '**NOME**',
    '"NOME"', 'NOME', '[NOME', 'NOME]', '[PRIMEIRO NOME]',
  ])('"%s" volta como o primeiro nome', (mark) => {
    expect(restoreOwnName(`${mark}, o vale é mensal.`, ERIKA)).toBe('Érika, o vale é mensal.');
    expect(restoreOwnName(`O vale é mensal, ${mark}.`, ERIKA)).toBe('O vale é mensal, Érika.');
    expect(normalizeNameMark(`A ${mark} perguntou do vale.`)).toBe(`A ${NAME_MARK} perguntou do vale.`);
  });

  it.each([
    ['Oi, [NOME_1]! O vale é mensal.', 'Oi! O vale é mensal.'],
    ['[SEU NOME AQUI], o vale é mensal.', 'O vale é mensal.'],
    ['O vale é mensal, [NOME_1].', 'O vale é mensal.'],
    ['Claro, [NOME_1], o vale é mensal.', 'Claro, o vale é mensal.'],
    ['Certo. [NOME DO COLABORADOR]: o vale é mensal.', 'Certo. O vale é mensal.'],
    ['Veja (NOME_1) o vale.', 'Veja o vale.'],
    ['O vale, [NOME_1]\n\nNo mercado.', 'O vale\n\nNo mercado.'],
  ])('não reconhecida, sai sem sobra de pontuação: "%s"', (text, expected) => {
    expect(restoreOwnName(text, ERIKA)).toBe(expected);
  });

  it.each(['O vale é mensal.', 'O nome do plano está no cartão.', 'Informe o seu nome (nome completo).'])(
    'sem a marca, o texto não muda: "%s"',
    (text) => {
      expect(restoreOwnName(text, ERIKA)).toBe(text);
    },
  );

  it('sem saber quem é a pessoa, a marca sai', () => {
    expect(restoreOwnName('Oi, [NOME]!')).toBe('Oi!');
  });
});

describe('texto de quem ainda não confirmou os dados', () => {
  it.each(['20/06/1988, 654', '654', '6 5 4', '20/6', '20 06 88', 'nasci em junho', 'meu cpf é esse'])(
    '"%s" não é gravado',
    (text) => {
      expect(toStorableText(text, PENDING)).toBeUndefined();
    },
  );

  it('pergunta sem números é gravada', () => {
    expect(toStorableText('qual o valor do vale?', PENDING)).toBe('qual o valor do vale?');
  });
});
