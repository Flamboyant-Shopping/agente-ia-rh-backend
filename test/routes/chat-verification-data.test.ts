import type { BaseMessage } from '@langchain/core/messages';
import { beforeEach, describe, expect, it } from 'vitest';
import { DailyBudget } from '../../src/pipeline/budget.js';
import { ClaudeGenerator } from '../../src/pipeline/claude-generator.js';
import { getSession } from '../../src/pipeline/sessions.js';
import { assembleKnowledgeBase, currentKnowledgeBase, setKnowledgeBase } from '../../src/knowledge/knowledge-base.js';
import { memoryFor, TURN_WINDOW } from '../../src/rag/memory.js';
import { TfidfRetriever } from '../../src/rag/retriever.js';
import { confirmacaoCerta, criarAppDeTeste } from '../helpers/app.js';
import { criarChatFalso, PRECOS } from '../helpers/fake-chat.js';

// Data de nascimento e dígitos do CPF nunca chegam ao Claude, à busca, à memória, ao histórico nem a perguntaReescrita.
// Os testes leem o conteúdo enviado ao modelo falso nas chamadas de resposta, reescrita e resumo.
// Bruno (fictício): nascimento 12/03/1990, dígitos do CPF 123

const DADOS = confirmacaoCerta('bruno');
const JA_CONFIRMADOS = 'Os seus dados já estão confirmados. Como posso ajudar?';
// Sem o dia da admissão, que tem resposta já escrita, sem o Claude
const PRIMEIRA = 'Se eu trabalhar só 15 dias, recebo o vale inteiro?';
const CONTINUACAO = 'Como falei, vou trabalhar só 15 dias. Neste caso, quanto eu receberia?';
const CONTINUACAO_COM_DADOS = `Como falei, vou trabalhar só 15 dias. Meus dados são ${DADOS}. Neste caso, quanto eu receberia?`;
const REESCRITA = 'Se eu trabalhar só 15 dias, quanto recebo de vale alimentação no primeiro mês?';

let textoCurto = REESCRITA;

const chat = criarChatFalso({
  resposta: async () => ({
    resposta: 'No mês da admissão, o vale é proporcional.',
    tema: 'Vale Alimentação / Refeição',
    confianca: 0.9,
    itensUsados: ['va-admissao-valor'],
  }),
  texto: async () => textoCurto,
});

const teste = criarAppDeTeste({
  gerador: new ClaudeGenerator({
    createModel: chat.criarModelo,
    model: 'claude-haiku-5-5',
    maxTokens: 400,
    timeoutMs: 1000,
    callsPerMinute: 1000,
    prices: PRECOS,
    budget: new DailyBudget(1),
    logger: { warn: () => {} },
  }),
});

/** Mensagem do usuário enviada ao modelo em cada chamada (sem o prompt de sistema, que é fixo) */
const enviados = (mock: { mock: { calls: [BaseMessage[], unknown][] } }) =>
  mock.mock.calls.map(([mensagens]) => String(mensagens.at(-1)?.content));

/** Nem os dados, nem a máscara no lugar deles */
function semDados(...textos: string[]) {
  expect(textos.length).toBeGreaterThan(0);
  for (const texto of textos) {
    for (const dado of [/12\/0?3/, /1990/, /de março/, /(?<!\d)123(?!\d)/, /\[DATA\]/]) expect(texto).not.toMatch(dado);
  }
}

const memoriaDe = async (sessaoId: string) => JSON.stringify(await memoryFor(sessaoId).turns());
const historicoDe = (sessaoId: string) => JSON.stringify(getSession(sessaoId)?.history);

beforeEach(() => {
  textoCurto = REESCRITA;
  chat.resposta.mockClear();
  chat.texto.mockClear();
});

describe('mensagem só com os dados, com a pessoa já identificada', () => {
  it('recebe o texto fixo, sem chamar o Claude nem juntar com a pergunta anterior', async () => {
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', PRIMEIRA, sessaoId);
    chat.resposta.mockClear();

    const saida = await teste.enviar('bruno', DADOS, sessaoId);
    expect(saida).toMatchObject({ camada: 4, respostas: [JA_CONFIRMADOS], estadoSessao: 'identificado' });
    expect(saida.perguntaReescrita).toBeUndefined();
    expect(saida.llm.chamadas).toEqual([]);
    expect(chat.resposta).not.toHaveBeenCalled();
    expect(chat.texto).not.toHaveBeenCalled();
    semDados(await memoriaDe(sessaoId), historicoDe(sessaoId));

    // A pergunta seguinte também não leva os dados
    await teste.enviar('bruno', CONTINUACAO, sessaoId);
    semDados(...enviados(chat.texto), ...enviados(chat.resposta));
  });

  it('com o atendente ativo, o bot continua em silêncio', async () => {
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', 'quero falar com um atendente', sessaoId);
    expect(await teste.enviar('bruno', DADOS, sessaoId)).toMatchObject({ camada: 3, respostas: [] });
  });
});

describe('conteúdo enviado ao Claude quando os dados vêm junto com uma pergunta', () => {
  it('reescrita e resposta recebem só a pergunta, na mensagem atual e no histórico', async () => {
    const sessaoId = await teste.identificar('bruno');
    await teste.enviar('bruno', `${PRIMEIRA} ${DADOS}`, sessaoId);
    const saida = await teste.enviar('bruno', CONTINUACAO_COM_DADOS, sessaoId);

    const [reescrita] = enviados(chat.texto);
    expect(reescrita).toContain(`Colaborador: ${PRIMEIRA}\n`);
    expect(reescrita).toContain(`<mensagem>\n${CONTINUACAO}\n</mensagem>`);

    const respostas = enviados(chat.resposta);
    expect(respostas).toHaveLength(2);
    expect(respostas[0]).toContain(`<pergunta>\n${PRIMEIRA}\n</pergunta>`);
    expect(respostas[1]).toContain(`<pergunta>\n${CONTINUACAO}\n</pergunta>`);
    expect(respostas[1]).toContain(`Colaborador: ${PRIMEIRA}\n`);

    expect(saida.perguntaReescrita).toBe(REESCRITA);
    semDados(reescrita, ...respostas, ...saida.respostas, await memoriaDe(sessaoId), historicoDe(sessaoId));
  });

  it('resumo recebe as trocas antigas sem os dados', async () => {
    textoCurto = 'Perguntou o valor do vale.';
    const sessaoId = await teste.identificar('bruno');
    for (let i = 0; i < TURN_WINDOW + 2; i++) {
      await teste.enviar('bruno', `qual o valor do vale? nasci em 12 de março de 1990, cpf 123`, sessaoId);
    }
    const resumos = enviados(chat.texto);
    expect(resumos).toHaveLength(2);
    for (const resumo of resumos) expect(resumo).toContain('<trocas>\nColaborador: qual o valor do vale?\n');
    expect(resumos[1]).toContain('<resumo_anterior>');
    semDados(...resumos);
  });

  it('dúvida escrita com os dados antes da confirmação é respondida sem eles', async () => {
    const { sessaoId } = await teste.enviar(
      'bruno',
      'nasci em 12 de março de 1990, se eu trabalhar só 15 dias, recebo o vale inteiro?',
    );
    const saida = await teste.enviar('bruno', DADOS, sessaoId);
    expect(saida.camada).toBe(7);
    const [resposta] = enviados(chat.resposta);
    expect(resposta).toContain('<pergunta>\nse eu trabalhar só 15 dias, recebo o vale inteiro?\n</pergunta>');
    semDados(resposta, ...saida.respostas, await memoriaDe(sessaoId), historicoDe(sessaoId));
  });
});

it('a busca nunca recebe os dados, nem ao juntar a pergunta anterior', async () => {
  const buscas: string[] = [];
  class RetrieverComRegistro extends TfidfRetriever {
    override search(...args: Parameters<TfidfRetriever['search']>) {
      buscas.push(args[0]);
      return super.search(...args);
    }
  }
  const original = currentKnowledgeBase();
  setKnowledgeBase(assembleKnowledgeBase(original, new RetrieverComRegistro(original.items)));
  try {
    // Reescrita que não acha nada: a esteira junta a mensagem com a pergunta anterior
    textoCurto = 'xpto qwerty zzz';
    const { sessaoId } = await teste.enviar('bruno', 'nasci em 12 de março, o que é xpto qwerty zzz?');
    await teste.enviar('bruno', 'nasci em 12 de março, qual o valor do vale?', sessaoId);
    await teste.enviar('bruno', DADOS, sessaoId);
    await teste.enviar('bruno', `e isso, com ${DADOS}, serve pra mim também?`, sessaoId);
    await teste.enviar('bruno', DADOS, sessaoId);
  } finally {
    setKnowledgeBase(original);
  }
  expect(buscas.length).toBeGreaterThan(0);
  semDados(...buscas);
});
