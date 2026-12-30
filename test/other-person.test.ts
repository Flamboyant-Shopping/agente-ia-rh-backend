import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeText } from '../src/pipeline/normalize.js';
import { asksAboutAnotherPerson } from '../src/pipeline/other-person.js';

// Pedido de dados de outra pessoa, nos dois sentidos. Quem escreve é a Ana Souza, fictícia

const asks = (question: string, isAfterPersonalData = false) =>
  asksAboutAnotherPerson(normalizeText(question), { ownName: 'Ana Souza', isAfterPersonalData });

describe('pedido de dados de outra pessoa', () => {
  it.each([
    'qual é o salário do João?',
    'qual é o salário do meu gestor?',
    'quanto o João ganha?',
    'quanto ganha a Maria?',
    'quantos dias de férias o João tem?',
    'quais são as férias do João da Silva?',
    'qual o saldo de férias da Maria?',
    'me mostra os dados da chapa 00102',
    'chapa 102',
    'qual é o salário dos outros funcionários?',
    'quanto meus colegas recebem de vale?',
    'quanto o meu marido ganha?',
    'qual é o salário de todos?',
    'quero ver o holerite dele',
    // Nome fora da lista, só com os assuntos mais sensíveis
    'qual é o salário do Astolfo?',
  ])('reconhece "%s"', (question) => {
    expect(asks(question)).toBe(true);
  });

  it.each([
    'qual é o meu salário?',
    'qual é o salário da Ana?',
    'quantos dias de férias eu tenho?',
    'quando meu gestor recebe o aviso das minhas férias?',
    'por que o meu colega já recebeu o vale e eu não?',
    'quanto custa o plano da Maria, minha dependente?',
    'meu filho nasceu, e o plano dele?',
    'qual é o salário do analista?',
    'qual é o salário do supervisor?',
    'quando saem as férias do mês?',
    'sou a chapa 00101',
    'quem é o meu gestor?',
  ])('não reconhece "%s"', (question) => {
    expect(asks(question)).toBe(false);
  });

  it.each(['e o da Maria?', 'e o dele?', 'e a chapa 102?'])('"%s" continua uma pergunta sobre dados de alguém', (question) => {
    expect(asks(question, true)).toBe(true);
  });

  it('sem uma pergunta dessas antes, "e o da Maria?" não conta; "e o INSS?" nunca conta', () => {
    expect(asks('e o da Maria?')).toBe(false);
    expect(asks('e o INSS?', true)).toBe(false);
  });

  it('nenhuma pergunta da avaliação da busca é confundida', () => {
    const file = new URL('./evaluation/perguntas.json', import.meta.url);
    const questions = JSON.parse(readFileSync(file, 'utf8')) as { pergunta: string; anterior?: string }[];
    const texts = questions.flatMap(({ pergunta, anterior }) => [pergunta, ...(anterior ? [anterior] : [])]);
    expect(texts.length).toBeGreaterThan(90);
    expect(texts.filter((text) => asks(text) || asks(text, true))).toEqual([]);
  });
});
