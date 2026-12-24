import { beforeEach, describe, expect, it } from 'vitest';
import { knowledgeItems } from '../../src/data/loader.js';
import { messages } from '../../src/pipeline/messages.js';
import { confirmacaoCerta, criarAppDeTeste, ids } from '../helpers/app.js';
import { montarGeradorFalso } from '../helpers/fake-chat.js';

// Junção de perguntas e respostas já escritas da admissão, pelo POST /api/chat com o Claude falso.
// O modelo falso responde com o item do vale: se for chamado num assunto novo, o teste mostra.

const REWRITTEN = 'Quanto custa a segunda via do cartão do vale?';
const { gerador, resposta, texto } = montarGeradorFalso(
  {
    resposta: async () => ({
      resposta: 'Resposta do Claude.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-admissao-valor'],
    }),
    texto: async () => REWRITTEN,
  },
  { callsPerMinute: 1000 },
);

const { enviar, identificar, perguntar } = criarAppDeTeste({ gerador });
const EARLY = 'Entrei no dia 10. Quando vou receber o valor cheio?';

const expectNoCalls = () => {
  expect(resposta).not.toHaveBeenCalled();
  expect(texto).not.toHaveBeenCalled();
};

beforeEach(() => {
  resposta.mockClear();
  texto.mockClear();
});

describe('assunto novo depois de outra pergunta', () => {
  it.each(['como funciona a PLR?', 'tem auxílio creche?', 'e tem auxílio creche?', 'tem estacionamento?'])(
    '"%s" depois do vale não herda a pergunta, os itens nem a última resposta',
    async (question) => {
      const sessaoId = await identificar('bruno');
      expect((await enviar('bruno', 'qual o valor do vale?', sessaoId)).camada).toBe(6);
      const saida = await enviar('bruno', question, sessaoId);
      expect(saida.camada).toBe(8);
      expect(ids(saida)).toEqual([]);
      expect(saida.perguntaReescrita).toBeUndefined();
      expectNoCalls();
    },
  );

  it('continuação de verdade ainda usa a conversa', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', 'perdi meu cartão do vale', sessaoId);
    const saida = await enviar('bruno', 'e quanto custa isso?', sessaoId);
    expect(texto).toHaveBeenCalledTimes(1);
    expect(saida.perguntaReescrita).toBe(REWRITTEN);
  });
});

describe('admissão até o dia 15', () => {
  it.each([
    EARLY,
    'Entrei no dia 15. Quando vou receber o valor cheio?',
    'Fui admitido no dia 10. Quando vou receber o valor cheio?',
    'Comecei em 10/12. Quando vou receber o valor cheio?',
    'Entrei antes do dia 15, vou receber o vale cheio?',
    'Comecei antes da compra, vou receber o vale cheio?',
  ])('"%s" recebe o texto fixo, sem chamar o Claude', async (question) => {
    const saida = await perguntar('bruno', question);
    expect(saida).toMatchObject({ camada: 7, respostas: [messages.earlyAdmission], llmUsada: false });
    expect(ids(saida)).toEqual(['va-admissao-valor']);
    expect(saida.llm.chamadas).toEqual([]);
    expect(saida.custo.llmUsd).toBe(0);
    expectNoCalls();
  });

  it.each(['como falei, nesse caso quanto seria?', 'e quanto eu recebo no primeiro mês?'])(
    'a continuação "%s" usa o dia da pergunta anterior, sem reescrita',
    async (question) => {
      const sessaoId = await identificar('bruno');
      await enviar('bruno', EARLY, sessaoId);
      const saida = await enviar('bruno', question, sessaoId);
      expect(saida.respostas).toEqual([messages.earlyAdmission]);
      expectNoCalls();
    },
  );

  it('a dúvida escrita antes da confirmação também vale, inclusive para a continuação', async () => {
    const { sessaoId } = await enviar('bruno', EARLY);
    const confirmacao = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmacao.respostas).toEqual([`Obrigado, Bruno! Dados confirmados. ${messages.earlyAdmission}`]);
    const saida = await enviar('bruno', 'como falei, nesse caso quanto seria?', sessaoId);
    expect(saida.respostas).toEqual([messages.earlyAdmission]);
    expectNoCalls();
  });

  it.each([
    'O vale cai no dia 10?',
    'comecei dia 2, quando chega meu cartão do vale?',
    // Pode ser dia 17: sem saber de que lado da compra a pessoa entrou, segue com o Claude
    'Entrei antes do dia 20, vou receber o vale cheio?',
  ])('"%s" não recebe o texto fixo', async (question) => {
    expect((await perguntar('bruno', question)).respostas[0]).not.toContain(messages.earlyAdmission);
    expect(resposta).toHaveBeenCalledTimes(1);
  });
});

describe('admissão do dia 16 em diante', () => {
  const LATE = 'Entrei no dia 20. Quando vou receber o valor cheio?';
  const APPROVED = knowledgeItems.find(({ id }) => id === 'va-admissao-valor')!.respostaAprovada;

  it.each([
    'Entrei no dia 16. Quando vou receber o valor cheio?',
    LATE,
    'Fui admitido no dia 20. Quando vou receber o valor cheio?',
    'Comecei em 20/12. Quando vou receber o valor cheio?',
    'Entrei depois do dia 15, vou receber o vale cheio?',
    'Comecei depois da compra, vou receber o vale cheio?',
  ])('"%s" recebe a resposta aprovada do item, sem chamar o Claude', async (question) => {
    const saida = await perguntar('bruno', question);
    expect(saida).toMatchObject({ camada: 7, respostas: [APPROVED], llmUsada: false });
    expect(ids(saida)).toEqual(['va-admissao-valor']);
    expect(saida.llm.chamadas).toEqual([]);
    expect(saida.custo.llmUsd).toBe(0);
    expectNoCalls();
  });

  it.each(['como falei, nesse caso quanto seria?', 'e quanto eu recebo no primeiro mês?'])(
    'a continuação "%s" usa o dia da pergunta anterior, sem reescrita',
    async (question) => {
      const sessaoId = await identificar('bruno');
      await enviar('bruno', LATE, sessaoId);
      expect((await enviar('bruno', question, sessaoId)).respostas).toEqual([APPROVED]);
      expectNoCalls();
    },
  );

  it('o dia da mensagem atual vence o anterior, para os dois lados', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', EARLY, sessaoId);
    const late = await enviar('bruno', 'e se eu entrar dia 20, recebo o vale cheio?', sessaoId);
    expect(late.respostas).toEqual([APPROVED]);
    const early = await enviar('bruno', 'e se eu entrar dia 10, recebo o vale cheio?', sessaoId);
    expect(early.respostas).toEqual([messages.earlyAdmission]);
    expectNoCalls();
  });

  it('pergunta sobre outro assunto continua com o Claude', async () => {
    const saida = await perguntar('bruno', 'comecei dia 20, quando chega meu cartão do vale?');
    expect(saida.respostas[0]).not.toContain(APPROVED);
    expect(resposta).toHaveBeenCalledTimes(1);
  });
});
