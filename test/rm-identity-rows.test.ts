import { describe, expect, it } from 'vitest';
import { toContractType, toFirstName, toLevel } from '../src/rm/employee-profile.js';
import { toEmploymentLinks, toRegistrationCount } from '../src/rm/identity-rows.js';
import { parsePhone } from '../src/rm/phone.js';
import { isoDay } from '../src/rm/sql-day.js';
import { employmentLinkRow, registrationRow } from './helpers/rm-rows.js';

// Traduções da identificação pelo RM: celular, data, contrato, nível, nome e linhas. Todos os dados são fictícios

describe('celular', () => {
  it.each([
    '+55 62 90000-0001',
    '5562900000001',
    '62900000001',
    '(62) 90000-0001',
    // Sem o 9 da frente, como pode chegar do WhatsApp
    '+55 62 0000-0001',
    '6200000001',
  ])('%s é o mesmo número', (phone) => {
    expect(parsePhone(phone)).toEqual({ areaCode: '62', lastDigits: '00000001' });
  });

  it('55 sem código do país é o DDD 55', () => {
    expect(parsePhone('55900000001')).toEqual({ areaCode: '55', lastDigits: '00000001' });
  });

  it.each([
    ['vazio', ''],
    ['curto', '90000-0001'],
    ['de outro país', '+1 212 555 0100'],
    ['de outro país, com 13 dígitos', '+44 20 7946 09580'],
    ['DDD que não existe', '20900000001'],
    ['11 dígitos sem o 9', '62800000001'],
    ['longo', '+55 62 90000-00011'],
  ])('%s: não é um celular do cadastro', (_name, phone) => {
    expect(parsePhone(phone)).toBeUndefined();
  });
});

describe('data', () => {
  it('DD/MM/AAAA vira AAAA-MM-DD', () => {
    expect(isoDay('12/03/1990')).toBe('1990-03-12');
    expect(isoDay('29/02/2000')).toBe('2000-02-29');
  });

  it.each(['31/02/1990', '29/02/2001', '00/01/1990', '12/13/1990', '1990-03-12', '12/3/1990', '12031990', ''])(
    '"%s" não é uma data',
    (date) => {
      expect(isoDay(date)).toBeUndefined();
    },
  );
});

describe('contrato e nível', () => {
  it.each([
    ['N', 'CLT'], ['R', 'CLT'], ['T', 'estagio'], ['O', 'PJ'], ['n ', 'CLT'],
    ['A', null], ['D', null], ['', null], [null, null],
  ])('CODTIPO %s: %s', (code, contractType) => {
    expect(toContractType(code)).toBe(contractType);
  });

  it.each([
    ['AUXILIAR DE LIMPEZA', 'auxiliar'], ['AUX. DE COZINHA', 'auxiliar'], ['AJUDANTE GERAL', 'auxiliar'],
    ['ASSISTENTE DE DP', 'assistente'], ['ASSIST. FINANCEIRO', 'assistente'],
    ['ANALISTA DE SISTEMAS PL', 'analista'],
    ['COORDENADOR DE TI', 'coordenador'], ['COORDENADORA DE TI', 'coordenador'],
    ['COORDENADOR(A) DE TI', 'coordenador'], ['COORD. DE TI', 'coordenador'],
    ['ENCARREGADO DE OBRA', 'encarregado'], ['ENCARREGADA DE LOJA', 'encarregado'], ['ENCAR. DE LOJA', 'encarregado'],
    ['LÍDER DE EQUIPE', 'lider'], ['LIDER DE EQUIPE', 'lider'], ['Gerente Comercial', 'gerente'],
  ])('%s: nível %s', (jobTitle, level) => {
    expect(toLevel(jobTitle, 'CLT')).toBe(level);
  });

  // Nunca supor: a palavra só vale no começo, e cargo fora da lista fica sem nível
  it.each(['PORTEIRO', 'SUPERVISOR DE LOJA', 'TECNICO ANALISTA', 'ANALISTAS', 'SUBGERENTE', '', '  ', null])(
    'cargo "%s" fica sem nível',
    (jobTitle) => {
      expect(toLevel(jobTitle, 'CLT')).toBeNull();
      expect(toLevel(jobTitle, null)).toBeNull();
    },
  );

  it('estagiário tem esse nível com qualquer cargo', () => {
    for (const jobTitle of ['ANALISTA', 'PORTEIRO', null]) expect(toLevel(jobTitle, 'estagio')).toBe('estagiario');
  });

  it('primeiro nome como o agente chama a pessoa', () => {
    expect(toFirstName('ANA SOUZA')).toBe('Ana');
    expect(toFirstName('  ÉRICA  LIMA ')).toBe('Érica');
    expect(toFirstName('JOÃO')).toBe('João');
  });
});

describe('linhas das consultas', () => {
  it('quantidade de vínculos', () => {
    expect(toRegistrationCount([registrationRow(0)])).toBe(0);
    expect(toRegistrationCount([registrationRow(2)])).toBe(2);
    for (const rows of [[], [registrationRow(), registrationRow()], [registrationRow('1')], [registrationRow(-1)], [{}]]) {
      expect(toRegistrationCount(rows)).toBeUndefined();
    }
  });

  it('vínculo, com a chapa em texto, os zeros à esquerda e sem os espaços do fim', () => {
    expect(toEmploymentLinks([employmentLinkRow({ CHAPA: '00101   ' })])).toEqual([
      {
        companyCode: 99,
        employeeNumber: '00101',
        personCode: '9001',
        name: 'PESSOA FICTICIA DE TESTE',
        contractType: 'CLT',
        level: 'analista',
        jobTitle: 'ANALISTA DE TESTE',
        department: 'SECAO FICTICIA',
        companyName: 'EMPRESA FICTICIA',
      },
    ]);
  });

  it('cargo, seção e coligada podem faltar', () => {
    expect(toEmploymentLinks([employmentLinkRow({ CARGO: null, SECAO: null, COLIGADA: null, CODTIPO: null })])).toMatchObject([
      { contractType: null, level: null, jobTitle: null, department: null, companyName: null },
    ]);
  });

  it.each([
    ['chapa como número', { CHAPA: 101 }],
    ['chapa vazia', { CHAPA: ' ' }],
    ['chapa longa', { CHAPA: '0'.repeat(17) }],
    ['sem pessoa', { CODPESSOA: null }],
    ['sem nome', { NOME: ' ' }],
    ['coligada em texto', { CODCOLIGADA: '99' }],
  ])('uma linha fora do formato recusa todas: %s', (_name, changes) => {
    expect(toEmploymentLinks([employmentLinkRow(), employmentLinkRow(changes)])).toBeUndefined();
  });
});
