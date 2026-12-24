import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../../src/data/loader.js';
import type { Employee } from '../../src/domain/types.js';
import { env } from '../../src/env.js';
import { ClaudeGenerator } from '../../src/pipeline/claude-generator.js';
import { messages } from '../../src/pipeline/messages.js';
import { DailyBudget } from '../../src/pipeline/budget.js';
import { setGenerator } from '../../src/pipeline/pipeline.js';
import { PROMPT_SISTEMA } from '../../src/pipeline/system-prompt.js';
import { TfidfRetriever } from '../../src/rag/retriever.js';
import { TURN_WINDOW } from '../../src/rag/memory.js';
import { confirmacaoCerta, criarAppDeTeste, ids } from '../helpers/app.js';
import { criarChatFalso, CUSTO_USO, CUSTO_USO_CURTO, PRECOS } from '../helpers/fake-chat.js';

// Regressão do teste manual completo com o perfil Bruno (POST /api/chat, modo roteirizado, sem rede). Casos cobertos:
// - perguntas de dado pessoal (salário, "quanto eu ganho", 13º) recebem a mensagem padrão na camada 4,
//   sem lacuna e nunca a resposta aprovada de um benefício na camada 6
// - perguntas da base que citam salário ou contracheque junto com o tema continuam indo para a base
// - pedido de permissão para perguntar, com quantidade e adjetivos, é condução: sem lacuna e sem transbordo
// - "por onde vou receber o vale?" traz o item do cartão (va-admissao-prazo) em 1º, acima do limiar da camada 7

const teste = criarAppDeTeste();
const { enviar, identificar, perguntar, listar } = teste;
const lacunas = () => listar<{ pergunta: string }>('/api/lacunas');

const DADO_PESSOAL = [
  'Qual é o valor do meu salário?',
  'quanto eu ganho?',
  'meu salário cai quando?',
  'quanto vou receber de 13º?',
  'quando cai a minha PLR?',
  'posso pedir adiantamento salarial?',
];

describe('teste manual: dado pessoal antes das camadas 6 e 7', () => {
  it.each(DADO_PESSOAL)('"%s" recebe a mensagem de dado pessoal, sem lacuna e sem camada 6', async (pergunta) => {
    const saida = await perguntar('bruno', pergunta);
    expect(saida.camada).toBe(4);
    expect(saida.respostas[0]).toContain('não consigo acessar os seus dados individuais');
    expect(saida.respostas[0]).not.toContain('1.222,00');
    expect(saida.itensUsados ?? []).toEqual([]);
    expect(await lacunas()).toEqual([]);
  });

  it.each([
    ['O vale alimentação é descontado no contracheque?', 'va-contracheque'],
    ['quanto desconta o plano do salario', 'ps-cen1'],
  ])('"%s" cita o tema e continua na base (%s)', async (pergunta, item) => {
    const saida = await perguntar('bruno', pergunta);
    expect(saida.camada).not.toBe(4);
    expect(ids(saida)).toContain(item);
  });

  it('"quanto eu ganho de vale refeição por mês?" cita o tema: não é dado pessoal e a busca acha o valor do vale', async () => {
    const pergunta = 'quanto eu ganho de vale refeição por mês?';
    expect((await perguntar('bruno', pergunta)).camada).not.toBe(4);
    const [primeiro] = await new TfidfRetriever(knowledgeItems).search(pergunta, findEmployee('bruno') as Employee, 3);
    expect(primeiro.item.id).toBe('va-valor');
  });
});

describe('teste manual: condução da conversa', () => {
  it.each([
    'Posso te perguntar algumas coisas importantes?',
    'posso te fazer umas perguntas rápidas?',
    'tenho algumas dúvidas',
    'queria tirar umas dúvidas simples',
  ])('"%s" convida a mandar a dúvida, sem lacuna nem transbordo', async (frase) => {
    const sessaoId = await identificar('bruno');
    const saida = await enviar('bruno', frase, sessaoId);
    expect(saida.camada).toBe(4);
    expect(saida.respostas[0]).toBe('Claro, Bruno! Pode mandar a sua dúvida.');
    expect(saida.transbordo).toBe(false);
    expect(await lacunas()).toEqual([]);
  });

  it('pedido de permissão com assunto segue para a busca', async () => {
    expect((await perguntar('bruno', 'posso te perguntar algumas coisas sobre o vale?')).camada).not.toBe(4);
  });

  it('condução repetida não dispara o transbordo de duas lacunas', async () => {
    const sessaoId = await identificar('carla');
    await enviar('carla', 'como funciona o vale transporte?', sessaoId);
    await enviar('carla', 'Posso te perguntar algumas coisas importantes?', sessaoId);
    await enviar('carla', 'tenho algumas dúvidas', sessaoId);
    expect((await lacunas()).map((l) => l.pergunta)).toEqual(['como funciona o vale transporte?']);
  });
});

// Segundo teste manual (Bruno): perguntas compostas, "sem informação" x "não entendi", lista de benefícios
describe('teste manual 2: perguntas com mais de um tema ou com conta', () => {
  it('"Qual o valor somado do meu vale e do meu plano?" vai para a camada 7 com itens dos dois temas', async () => {
    const saida = await perguntar('bruno', 'Qual o valor somado do meu vale e do meu plano?');
    expect(saida.camada).toBe(7);
    const temas = new Set((saida.itensUsados ?? []).map((item) => item.tema));
    expect(temas).toEqual(new Set(['Vale Alimentação / Refeição', 'Plano de Saúde']));
  });

  it('pedido de conta com um só tema também não recebe resposta pronta', async () => {
    expect((await perguntar('bruno', 'qual o valor total do vale?')).camada).not.toBe(6);
  });
});

describe('teste manual 2: sem informação x não entendi', () => {
  it.each(['Qual é o valor do bônus?', 'Se eu faltar algum dia, eu perco o meu bônus?', 'Eu tenho que trabalhar em feriados?'])(
    '"%s" recebe "sem informação" e vira lacuna',
    async (pergunta) => {
      const saida = await perguntar('bruno', pergunta);
      expect(saida.camada).toBe(8);
      expect(saida.respostas[0]).toMatch(/^Bruno, ainda não tenho essa informação\. Anotei a sua dúvida para a equipe de Pessoas/);
      expect(saida.itensUsados ?? []).toEqual([]);
      expect((await lacunas()).map((l) => l.pergunta)).toEqual([pergunta]);
    },
  );

  it.each(['Qual é o horário do meu trabalho?', 'Qual é a localização do meu trabalho?'])(
    '"%s" recebe a mensagem de dado pessoal, sem lacuna',
    async (pergunta) => {
      const saida = await perguntar('bruno', pergunta);
      expect(saida.camada).toBe(4);
      expect(saida.respostas[0]).toContain('não consigo acessar os seus dados individuais');
      expect(saida.respostas[0]).toContain('gestor');
      expect(await lacunas()).toEqual([]);
    },
  );

  it('"hmm" recebe "não entendi", sem lacuna', async () => {
    const saida = await perguntar('bruno', 'hmm');
    expect(saida.camada).toBe(8);
    expect(saida.respostas[0]).toContain('não entendi bem a sua dúvida');
    expect(await lacunas()).toEqual([]);
  });

  it('"como funciona a PLR?" é regra geral: sem informação e lacuna; "quando cai a minha PLR?" segue dado pessoal', async () => {
    expect((await perguntar('bruno', 'como funciona a PLR?')).camada).toBe(8);
    expect((await lacunas()).map((l) => l.pergunta)).toEqual(['como funciona a PLR?']);
    expect((await perguntar('bruno', 'quando cai a minha PLR?')).camada).toBe(4);
  });

  it('duas perguntas sem informação seguidas chamam o atendente', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', 'Qual é o valor do bônus?', sessaoId);
    expect((await enviar('bruno', 'Eu tenho que trabalhar em feriados?', sessaoId)).transbordo).toBe(true);
  });
});

describe('teste manual 2: lista de benefícios', () => {
  it.each(['Quais benefícios eu tenho?', 'quais são os meus benefícios?', 'o que eu recebo da empresa?', 'lista de benefícios'])(
    '"%s": Bruno recebe um item por tema (vale e plano CEN1) e o aviso do DP',
    async (pergunta) => {
      const saida = await perguntar('bruno', pergunta);
      expect(saida.camada).toBe(7);
      expect(ids(saida)).toEqual(['va-operadora', 'ps-cen1']);
      expect(saida.respostas).toHaveLength(1);
      expect(saida.respostas[0]).toContain('Vale Alimentação / Refeição');
      expect(saida.respostas[0]).toContain('CEN1');
      expect(saida.respostas[0]).toContain('confirmada com o Departamento Pessoal');
    },
  );

  it('Diego (estágio) recebe só o que a base libera para ele: não tem plano', async () => {
    const saida = await perguntar('diego', 'Quais benefícios eu tenho?');
    expect(saida.camada).toBe(7);
    expect(ids(saida)).toEqual(['ps-sem-plano']);
    expect(saida.respostas[0]).toContain('não têm plano de saúde');
  });
});

describe('teste manual 2: aberturas da camada 6', () => {
  it('nenhuma resposta pronta abre com "Boa pergunta"', async () => {
    const sessaoId = await identificar('bruno');
    for (const pergunta of ['qual o valor do vale?', 'qual é a operadora do vale?', 'quando o vale é creditado?']) {
      const saida = await enviar('bruno', pergunta, sessaoId);
      expect(saida.camada).toBe(6);
      expect(saida.respostas[0]).not.toContain('Boa pergunta');
    }
  });
});

// Terceiro teste manual (Bruno): atendimento humano, dúvida pendente e cortesia
describe('teste manual 3: bot em silêncio com o atendente ativo', () => {
  it('25 mensagens seguidas com o atendente são todas encaminhadas, com respostas vazias', async () => {
    const sessaoId = await identificar('bruno');
    expect((await enviar('bruno', 'quero falar com um atendente', sessaoId)).estadoSessao).toBe('com-atendente');
    for (let i = 1; i <= 25; i++) {
      const saida = await enviar('bruno', `mensagem ${i} para o atendente`, sessaoId);
      expect(saida.camada).toBe(3);
      expect(saida.respostas).toEqual([]);
      expect(saida.estadoSessao).toBe('com-atendente');
    }
  });

  it('as mensagens do modo atendente não contam para o limite por minuto da esteira do bot', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', 'quero falar com um atendente', sessaoId);
    for (let i = 0; i < 25; i++) await enviar('bruno', 'alguém aí?', sessaoId);
    // Encerrar também é mensagem do modo atendente; de volta ao bot, a contagem segue com as 3 mensagens anteriores
    expect((await enviar('bruno', 'encerrar atendimento', sessaoId)).estadoSessao).toBe('identificado');
    expect((await enviar('bruno', 'qual o valor do vale?', sessaoId)).camada).toBe(6);
  });

  it('acima do limite com o atendente ativo, a mensagem é encaminhada e só fica o aviso no log', async () => {
    const sessaoId = await identificar('bruno');
    for (let i = 0; i < env.LIMITE_POR_MINUTO - 3; i++) await enviar('bruno', 'oi', sessaoId);
    // A mensagem de número LIMITE_POR_MINUTO pede o atendente; a próxima já estaria acima do limite no modo bot
    expect((await enviar('bruno', 'quero falar com um atendente', sessaoId)).estadoSessao).toBe('com-atendente');
    expect((await enviar('bruno', 'oi', sessaoId)).camada).toBe(3);
    const saida = await enviar('bruno', 'ainda estou aqui', sessaoId);
    expect(saida.camada).toBe(3);
    expect(saida.respostas).toEqual([]);
  });
});

describe('teste manual 3: dúvida pendente só com pergunta de conteúdo', () => {
  it('"o meu nome é Bruno" na confirmação não vira dúvida pendente nem gasta tentativa', async () => {
    const { sessaoId } = await enviar('bruno', 'olá');
    const lembrete = await enviar('bruno', 'o meu nome é Bruno', sessaoId);
    expect(lembrete.camada).toBe(2);
    expect(lembrete.respostas[0]).toContain('data de nascimento');
    expect(lembrete.respostas[0]).not.toContain('tentativa');

    const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmado.respostas).toEqual(['Obrigado, Bruno! Dados confirmados. Como posso ajudar?']);
    expect(await lacunas()).toEqual([]);
  });

  it.each(['sou o Bruno', 'oi, meu nome é Bruno Lima', 'tudo bem?', 'ok'])(
    '"%s" antes da confirmação não vira dúvida pendente',
    async (mensagem) => {
      const { sessaoId } = await enviar('bruno', mensagem);
      const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
      expect(confirmado.respostas).toEqual(['Obrigado, Bruno! Dados confirmados. Como posso ajudar?']);
    },
  );

  it('pergunta de conteúdo continua pendente e é respondida depois da confirmação', async () => {
    const { sessaoId } = await enviar('bruno', 'qual o valor do vale?');
    const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmado.respostas[0]).toMatch(/^Obrigado, Bruno! Dados confirmados\. /);
    expect(ids(confirmado)).toContain('va-valor');
  });
});

describe('teste manual 3: cortesia na camada 4', () => {
  it.each(['tudo bem?', 'tudo certo?', 'como vai?', 'bom dia, tudo bem?', 'oi, tudo bem?'])(
    '"%s" recebe a resposta de cortesia, sem lacuna',
    async (mensagem) => {
      const saida = await perguntar('bruno', mensagem);
      expect(saida.camada).toBe(4);
      expect(saida.respostas).toEqual(['Tudo ótimo, Bruno! Em que posso ajudar?']);
      expect(await lacunas()).toEqual([]);
    },
  );
});

describe('teste manual: busca', () => {
  // A busca decide quais trechos vão ao Claude; no modo roteirizado (sem chave), a confiança é a própria similaridade
  it('"por onde vou receber o vale?" traz o item do cartão em 1º, acima do limiar da camada 7', async () => {
    const [primeiro] = await new TfidfRetriever(knowledgeItems).search('por onde vou receber o vale?', findEmployee('bruno') as Employee, 3);
    expect(primeiro.item.id).toBe('va-admissao-prazo');
    expect(primeiro.score).toBeGreaterThanOrEqual(env.LIMIAR_GERADA);
  });
});

describe('teste manual 4: até 3 dúvidas antes da confirmação', () => {
  it('responde a mais recente e lembra as outras pelo tema, no mesmo balão', async () => {
    const { sessaoId } = await enviar('bruno', 'qual o valor do vale?');
    await enviar('bruno', 'como peço a segunda via do cartão do vale?', sessaoId);
    await enviar('bruno', 'como funciona o plano de saúde?', sessaoId);
    const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmado.respostas).toHaveLength(1);
    expect(confirmado.respostas[0]).toMatch(/^Obrigado, Bruno! Dados confirmados\. /);
    expect(ids(confirmado).some((id) => id.startsWith('ps-'))).toBe(true);
    expect(confirmado.respostas[0]).toMatch(
      /Você também perguntou sobre Vale Alimentação \/ Refeição\. Quer que eu responda\?$/,
    );
  });

  it('guarda só as 3 últimas, em ordem, e a dúvida sem tema aparece pelas primeiras palavras', async () => {
    const { sessaoId } = await enviar('bruno', 'qual o valor do vale?');
    await enviar('bruno', 'xpto abcd efgh ijkl mnop qrst?', sessaoId);
    await enviar('bruno', 'como funciona o plano de saúde?', sessaoId);
    await enviar('bruno', 'como peço a segunda via do cartão do vale?', sessaoId);
    const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(ids(confirmado)).toContain('va-segunda-via');
    expect(confirmado.respostas[0]).toContain(
      'Você também perguntou sobre "xpto abcd efgh ijkl mnop..." e Plano de Saúde. Quer que eu responda?',
    );
    // A mais antiga (valor do vale) saiu da fila
    expect(confirmado.respostas[0]).not.toContain('Vale Alimentação / Refeição.');
  });

  it('com uma só dúvida, não acrescenta a linha', async () => {
    const { sessaoId } = await enviar('bruno', 'qual o valor do vale?');
    const confirmado = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmado.respostas[0]).not.toContain('Você também perguntou');
  });
});

describe('teste manual 4: com o Claude (modelo falso)', () => {
  let saidaResposta: unknown;
  const chat = criarChatFalso({ resposta: async () => saidaResposta, texto: async () => 'Resumo da conversa.' });
  const promptDa = (indice: number) => JSON.stringify(chat.resposta.mock.calls[indice][0].map((m) => m.content));

  beforeAll(() => {
    setGenerator(
      new ClaudeGenerator({
        createModel: chat.criarModelo,
        model: 'claude-haiku-5-5',
        maxTokens: 800,
        timeoutMs: 1000,
        callsPerMinute: 1000,
        prices: PRECOS,
        budget: new DailyBudget(1),
        logger: { warn: () => {} },
      }),
    );
  });
  afterAll(() => setGenerator());
  beforeEach(() => {
    chat.resposta.mockClear();
    chat.texto.mockClear();
  });

  const DESCONTO_15_DIAS = 'O valor do vale sofre desconto se eu trabalhar por apenas 15 dias?';

  it('"desconto" do vale com 15 dias: os dois itens vão ao Claude e a resposta separa os casos, sem lacuna', async () => {
    saidaResposta = {
      resposta:
        'Bruno, depende do caso. Se você foi admitido no meio do mês, o vale é proporcional aos dias trabalhados. Se forem faltas, o desconto é de R$ 47,00 por dia.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-admissao-valor', 'va-desconto-ausencia'],
    };
    const saida = await perguntar('bruno', DESCONTO_15_DIAS);
    expect(saida.camada).toBe(7);
    expect(promptDa(0)).toContain('[va-desconto-ausencia]');
    expect(promptDa(0)).toContain('[va-admissao-valor]');
    expect(ids(saida)).toEqual(['va-admissao-valor', 'va-desconto-ausencia']);
    expect(saida.respostas[0]).toContain('proporcional');
    expect(saida.respostas[0]).toContain('R$ 47,00');
    expect(await lacunas()).toEqual([]);
  });

  it('o prompt manda separar admissão no meio do mês e faltas, e não oferecer atendente', () => {
    expect(PROMPT_SISTEMA).toContain('a admissão no meio do mês (valor proporcional) e as faltas (desconto por dia)');
    expect(PROMPT_SISTEMA).toContain('Não ofereça atendente');
  });

  it.each([
    [0.9, false],
    [0.7, false],
    [0.6, true],
  ])('confiança %s: oferta de atendente = %s', async (confianca, comOferta) => {
    saidaResposta = { resposta: 'Bruno, o vale é proporcional.', tema: 'Vale Alimentação / Refeição', confianca, itensUsados: ['va-admissao-valor'] };
    const saida = await perguntar('bruno', DESCONTO_15_DIAS);
    expect(saida.camada).toBe(7);
    expect(saida.respostas[0].includes(messages.humanAgentOffer)).toBe(comOferta);
  });

  it('resposta da camada 6 com resumo da memória: llm.chamadas mostra o resumo e o custo dele', async () => {
    const sessaoId = await identificar('bruno');
    for (let i = 0; i < TURN_WINDOW; i++) {
      const saida = await enviar('bruno', 'Qual o valor do vale?', sessaoId);
      expect(saida.camada).toBe(6);
      expect(saida.llm.chamadas).toEqual([]);
    }
    const saida = await enviar('bruno', 'Qual o valor do vale?', sessaoId);
    expect(saida.camada).toBe(6);
    expect(saida.llmUsada).toBe(false);
    expect(chat.resposta).not.toHaveBeenCalled();
    expect(saida.llm.chamadas).toEqual([{ tipo: 'resumo', custoUsd: CUSTO_USO_CURTO }]);
    expect(saida.custo.llmUsd).toBeCloseTo(CUSTO_USO_CURTO, 10);
  });

  it('resposta da camada 7: llm.chamadas traz a resposta', async () => {
    saidaResposta = { resposta: 'Bruno, o vale é proporcional.', tema: 'Vale Alimentação / Refeição', confianca: 0.9, itensUsados: ['va-admissao-valor'] };
    const saida = await perguntar('bruno', DESCONTO_15_DIAS);
    expect(saida.llm.chamadas).toEqual([{ tipo: 'resposta', custoUsd: CUSTO_USO }]);
  });
});
