import { describe, expect, it } from 'vitest';
import { asksAboutAnotherSubject, findAdmission, statedEarlyAdmission } from '../src/pipeline/admission-rule.js';
import { hasFollowUpSignal, isFollowUp } from '../src/pipeline/conversation.js';
import { normalizeText } from '../src/pipeline/normalize.js';

// Regra provisória da admissão até o dia 15 e sinais de continuação, sem a esteira

describe('admissão informada na mensagem', () => {
  it.each([
    'entrei dia 10, quanto recebo?',
    'Entrei no dia 14. Quando vou receber o valor cheio?',
    'Entrei no dia 15. Quando vou receber o valor cheio?',
    'fui admitido no dia 10',
    'Fui admitida na empresa no dia 10',
    'comecei em 10/12',
    'comecei a trabalhar em 10 de dezembro',
    'comecei dia 10/12/2026',
    'entrei dia primeiro',
    'entrei antes do dia 15',
    'entrei um pouco antes da compra',
    'comecei até o dia 15',
    'minha admissão foi no dia 10',
    'e se eu entrar dia 10?',
  ])('até o dia 15 ou antes da compra: %s', (message) => {
    expect(statedEarlyAdmission(message)).toBe(true);
  });

  it.each([
    'Entrei no dia 16. Quando vou receber o valor cheio?',
    'entrei dia 20, recebo o vale inteiro esse mês?',
    'comecei em 20/10',
    'fui admitido depois do dia 15, como fica o ticket',
    'entrei depois da compra',
    // Pode ser dia 17: na dúvida, fica como antes da regra
    'entrei antes do dia 20',
    'e se eu entrar dia 20?',
    // Com mais de uma, vale a última
    'entrei dia 10, quer dizer, entrei dia 20',
  ])('do dia 16 em diante, a regra não se aplica: %s', (message) => {
    expect(statedEarlyAdmission(message)).toBe(false);
  });

  it.each([
    'O vale cai no dia 10?',
    'o vale vai entrar dia 10?',
    'quem entrou dia 10 recebe quanto?',
    'entrei de férias dia 10',
    'entrei dia 10 de férias',
    'não entrei dia 10',
    'entrei semana passada',
    'entrei há 10 dias',
    'faltei no dia 10',
    'qual o valor do vale?',
  ])('não informa o dia da admissão: %s', (message) => {
    expect(statedEarlyAdmission(message)).toBeUndefined();
  });
});

describe('admissão informada na pergunta anterior', () => {
  const PREVIOUS = 'entrei dia 10, quanto recebo?';

  it('a continuação usa o dia da pergunta anterior; assunto novo, não', () => {
    expect(findAdmission('e quando cai?', [PREVIOUS], true)).toEqual({ isEarly: true, previousQuestion: PREVIOUS });
    expect(findAdmission('qual o valor do vale?', [PREVIOUS], false)).toBeUndefined();
  });

  it('o dia da mensagem atual vence o da anterior', () => {
    expect(findAdmission('e se eu entrar dia 20?', [PREVIOUS], true)).toEqual({ isEarly: false });
  });

  it('só volta mais de uma pergunta enquanto elas também forem continuação', () => {
    expect(findAdmission('e o proporcional?', [PREVIOUS, 'e quando cai?'], true)?.previousQuestion).toBe(PREVIOUS);
    expect(findAdmission('e o proporcional?', [PREVIOUS, 'qual meu plano de saúde?'], true)).toBeUndefined();
  });
});

describe('pergunta sobre outro assunto, de quem disse quando entrou', () => {
  it.each([
    ['comecei dia 2, quando chega meu cartão do vale?', true],
    ['entrei dia 10, qual a senha do ticket?', true],
    ['entrei dia 10, qual meu plano de saúde?', true],
    ['fui admitido dia 10, como funciona a PLR?', true],
    ['entrei dia 10, quanto cai no cartão?', false],
    ['Fui admitido no dia 10. Quando vou receber o valor cheio?', false],
    ['entrei dia 10, o vale vem cheio?', false],
  ])('%s → %s', (message, expected) => {
    expect(asksAboutAnotherSubject(normalizeText(message))).toBe(expected);
  });
});

describe('sinais de continuação', () => {
  it.each([
    'e quanto custa isso?',
    'como falei, nesse caso quanto seria?',
    'então em que dia cai?',
    'e posso usar no mercado?',
    'mas e o valor?',
    'esse vem quando?',
  ])('continua a conversa: %s', (message) => {
    expect(isFollowUp(message, false)).toBe(true);
  });

  it.each([
    'como funciona a PLR?',
    'e a PLR?',
    'tem auxílio creche?',
    'e tem auxílio creche?',
    'então, como funciona o banco de horas?',
    'É possível trabalhar de casa?',
    'e possível trabalhar de casa?',
    'e aí, tem estacionamento?',
    'tem estacionamento?',
  ])('assunto novo não herda nada: %s', (message) => {
    expect(isFollowUp(message, false)).toBe(false);
    expect(hasFollowUpSignal(message)).toBe(false);
  });

  it('com tema próprio, só a expressão de continuação conta', () => {
    expect(isFollowUp('e qual a operadora do vale?', true)).toBe(false);
    expect(isFollowUp('nesse caso, quando o cartão fica pronto?', true)).toBe(true);
  });
});
