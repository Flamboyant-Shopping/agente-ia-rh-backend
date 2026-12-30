import type { BaseMessage } from '@langchain/core/messages';
import { beforeEach, describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../../src/data/loader.js';
import type { RegisteredEmployee } from '../../src/domain/types.js';
import { TURN_WINDOW } from '../../src/rag/memory.js';
import { NAME_MARK } from '../../src/security/own-name.js';
import { criarAppDeTeste } from '../helpers/app.js';
import { montarGeradorFalso } from '../helpers/fake-chat.js';

// Dados do perfil no conteúdo enviado ao Claude. Os campos vêm do próprio employees.json: um campo novo já entra na
// conferência e, se for enviado, reprova até ser incluído aqui de propósito.

/** Campos que podem ir para o Claude. Nenhum: no lugar do nome vai a marca [NOME] */
const ALLOWED_FIELDS: string[] = [];

/** Todos os textos do perfil, com o caminho do campo ("confirmacao.nascimento") */
function textFields(value: object, prefix = ''): [string, string][] {
  return Object.entries(value).flatMap(([key, field]): [string, string][] => {
    if (typeof field === 'object' && field !== null) return textFields(field, `${prefix}${key}.`);
    // cadastrado e ficticio são só true ou false
    return typeof field === 'boolean' ? [] : [[`${prefix}${key}`, String(field)]];
  });
}

const sentText = (calls: [BaseMessage[], ...unknown[]][]) =>
  JSON.stringify(calls.map(([messages]) => messages.map(({ content }) => content)));

const { gerador, resposta, texto } = montarGeradorFalso(
  {
    resposta: async () => ({
      resposta: 'Bruno, o vale é proporcional.',
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-admissao-valor'],
    }),
    texto: async () => 'Quanto custa a segunda via do cartão do vale?',
  },
  { callsPerMinute: 1000 },
);
const { enviar, identificar } = criarAppDeTeste({ gerador });
const bruno = findEmployee('bruno') as RegisteredEmployee;

beforeEach(() => {
  resposta.mockClear();
  texto.mockClear();
});

describe('dados do perfil enviados ao Claude', () => {
  it.each([
    ['resposta comum', {}],
    ['resposta no balão da confirmação', { omitName: true }],
    ['lista de benefícios', { benefitsList: true }],
  ])('%s: nenhum, só a marca do nome', async (_caso, options) => {
    // Cada campo com um texto único, que não aparece em nenhum outro lugar do prompt
    const mark = (value: object, prefix = ''): object =>
      Object.fromEntries(
        Object.entries(value).map(([key, field]) => {
          if (typeof field === 'object' && field !== null) return [key, mark(field, `${prefix}${key}.`)];
          return [key, typeof field === 'boolean' ? field : `<<${prefix}${key}>>`];
        }),
      );
    const marked = mark(bruno) as RegisteredEmployee;
    const items = knowledgeItems.slice(0, 3).map((item) => ({ item, similarity: 0.9 }));
    await gerador.generate('Se eu trabalhar só 15 dias?', marked, items, [], options);

    expect(resposta).toHaveBeenCalledTimes(1);
    const sent = sentText(resposta.mock.calls);
    const fields = textFields(marked);
    expect(fields.length).toBeGreaterThan(ALLOWED_FIELDS.length);
    expect(fields.filter(([, marker]) => sent.includes(marker)).map(([field]) => field)).toEqual(ALLOWED_FIELDS);
    expect(sent).toContain(`Primeiro nome: ${NAME_MARK}`);
  });

  it.each([
    ['O vale é proporcional, [NOME].', 'O vale é proporcional, Bruno.'],
    ['O vale é proporcional, [Nome].', 'O vale é proporcional, Bruno.'],
    ['O vale é proporcional, [NOME_1].', 'O vale é proporcional.'],
    ['O vale é proporcional.', 'O vale é proporcional.'],
  ])('a marca não aparece para a pessoa: "%s"', async (fromClaude, expected) => {
    resposta.mockImplementationOnce(async () => ({
      resposta: fromClaude,
      tema: 'Vale Alimentação / Refeição',
      confianca: 0.9,
      itensUsados: ['va-admissao-valor'],
    }));
    const sessaoId = await identificar('bruno');
    const saida = await enviar('bruno', 'Entrei antes do dia 20, vou receber o vale cheio?', sessaoId);
    expect(saida).toMatchObject({ camada: 7, respostas: [expected] });
  });

  it('numa conversa inteira, a resposta, a reescrita e o resumo não levam nenhum campo', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', 'O valor do vale sofre desconto se eu trabalhar por apenas 15 dias?', sessaoId);
    expect(resposta).toHaveBeenCalledTimes(1);
    await enviar('bruno', 'e quanto custa isso?', sessaoId);
    expect(texto).toHaveBeenCalledTimes(1);
    // A troca que passa da janela da memória pede o resumo
    for (let i = 0; i < TURN_WINDOW; i++) await enviar('bruno', 'qual o valor do vale?', sessaoId);
    expect(texto.mock.calls.length).toBeGreaterThan(1);

    const sent = sentText([...resposta.mock.calls, ...texto.mock.calls]);
    expect(sent).toContain(NAME_MARK);
    for (const [field, value] of textFields(bruno)) {
      if (!ALLOWED_FIELDS.includes(field)) expect(sent, field).not.toContain(value);
    }
  });
});
