import { describe, expect, it } from 'vitest';
import { currentKnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { asksAboutAnotherSubject, findAdmission, statedAdmission } from '../src/pipeline/admission-rule.js';
import { hasFollowUpSignal, isFollowUp } from '../src/pipeline/conversation.js';
import { normalizeText } from '../src/pipeline/normalize.js';

// Regra do dia da admissão e sinais de continuação, sem a esteira

const { topicKeywords } = currentKnowledgeBase();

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
    expect(statedAdmission(message)).toBe('early');
  });

  it.each([
    'Entrei no dia 16. Quando vou receber o valor cheio?',
    'entrei dia 20, recebo o vale inteiro esse mês?',
    'comecei em 20/10',
    'entrei dia 31',
    'fui admitido depois do dia 15, como fica o ticket',
    'entrei após o dia 20',
    'entrei depois da compra',
    'e se eu entrar dia 20?',
    // Com mais de uma, vale a última
    'entrei dia 10, quer dizer, entrei dia 20',
  ])('do dia 16 em diante ou depois da compra: %s', (message) => {
    expect(statedAdmission(message)).toBe('late');
  });

  it.each([
    // Pode ser dia 17
    'entrei antes do dia 20',
    'entrei até o dia 16',
    // Pode ser dia 12
    'entrei depois do dia 10',
    'entrei depois do dia 14',
    'entrei depois do dia 31',
    'entrei dia 0',
    'entrei dia 45',
  ])('sem saber de que lado da compra, nenhuma das duas respostas se aplica: %s', (message) => {
    expect(statedAdmission(message)).toBe('unclear');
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
    expect(statedAdmission(message)).toBeUndefined();
  });
});

describe('admissão informada na pergunta anterior', () => {
  const PREVIOUS = 'entrei dia 10, quanto recebo?';
  const LATE_PREVIOUS = 'entrei dia 20, quanto recebo?';
  const find = (message: string, previous: string[], isContinuation: boolean) =>
    findAdmission(message, previous, isContinuation, topicKeywords);

  it('a continuação usa o dia da pergunta anterior; assunto novo, não', () => {
    expect(find('e quando cai?', [PREVIOUS], true)).toEqual({ period: 'early', previousQuestion: PREVIOUS });
    expect(find('e quando cai?', [LATE_PREVIOUS], true)).toEqual({ period: 'late', previousQuestion: LATE_PREVIOUS });
    expect(find('qual o valor do vale?', [PREVIOUS], false)).toBeUndefined();
  });

  it('o dia da mensagem atual vence o da anterior, mesmo sem dar para saber o lado', () => {
    expect(find('e se eu entrar dia 20?', [PREVIOUS], true)).toEqual({ period: 'late' });
    expect(find('e se eu entrar antes do dia 20?', [PREVIOUS], true)).toEqual({ period: 'unclear' });
  });

  it('só volta mais de uma pergunta enquanto elas também forem continuação', () => {
    expect(find('e o proporcional?', [PREVIOUS, 'e quando cai?'], true)?.previousQuestion).toBe(PREVIOUS);
    expect(find('e o proporcional?', [PREVIOUS, 'qual meu plano de saúde?'], true)).toBeUndefined();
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
    expect(asksAboutAnotherSubject(normalizeText(message), topicKeywords)).toBe(expected);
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
    expect(isFollowUp(message, false, topicKeywords)).toBe(true);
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
    expect(isFollowUp(message, false, topicKeywords)).toBe(false);
    expect(hasFollowUpSignal(message, topicKeywords)).toBe(false);
  });

  it('com tema próprio, só a expressão de continuação conta', () => {
    expect(isFollowUp('e qual a operadora do vale?', true, topicKeywords)).toBe(false);
    expect(isFollowUp('nesse caso, quando o cartão fica pronto?', true, topicKeywords)).toBe(true);
  });
});
