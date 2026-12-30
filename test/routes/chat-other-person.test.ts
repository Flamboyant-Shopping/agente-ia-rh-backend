import { describe, expect, it } from 'vitest';
import { messages } from '../../src/pipeline/messages.js';
import { listAlerts, listGaps } from '../../src/pipeline/records.js';
import { getSession } from '../../src/pipeline/sessions.js';
import { NOT_STORED_TEXT } from '../../src/security/storable-text.js';
import { createRmChat } from '../helpers/rm-chat.js';

// Pedidos repetidos de dados de outras pessoas. As frases reconhecidas estão em other-person.test.ts

const BY_NAME = 'qual é o salário do João?';
const BY_NUMBER = 'quantos dias de férias a chapa 00102 tem?';
const BY_GROUP = 'quanto os outros funcionários recebem de 13º?';
const FOLLOW_UP = 'e o da Maria?';
const NOTICE = messages.repeatedOtherPersonRequests;

const chat = createRmChat();
const { send, identify } = chat;

describe('insistência em dados de outras pessoas', () => {
  it.each(['none', 'simulated'] as const)('com %s, avisa do terceiro em diante e gera um alerta só, sem trecho', async (kind) => {
    await chat.restart(kind);
    const sessaoId = await identify('ana');
    const outputs = [];
    for (const question of [BY_NAME, BY_NUMBER, BY_GROUP, FOLLOW_UP]) outputs.push(await send('ana', question, sessaoId));

    expect(outputs.map(({ respostas }) => respostas[0].endsWith(` ${NOTICE}`))).toEqual([false, false, true, true]);
    expect(outputs.map(({ alerta }) => alerta)).toEqual([false, false, true, false]);
    for (const output of outputs) {
      expect(output).toMatchObject({ camada: 4, transbordo: false, estadoSessao: 'identificado', llmUsada: false });
      expect(output.respostas).toHaveLength(1);
    }
    expect(outputs[1].respostas).toEqual([messages.otherPersonData('Ana')]);
    expect(listAlerts()).toEqual([expect.objectContaining({ tipo: 'burla', trecho: NOT_STORED_TEXT })]);
    expect(listGaps()).toEqual([]);
    expect(chat.keys).toEqual([]);

    await chat.close();
    expect(chat.repository.alerts).toEqual([expect.objectContaining({ type: 'bypass', messageId: null })]);
    expect(chat.repository.alerts[0]).not.toHaveProperty('isUnlinked');
    expect(chat.repository.conversations.get(sessaoId)).toMatchObject({ state: { otherPersonRequests: 4 } });
  });

  it('a contagem continua depois de reiniciar, sem outro alerta', async () => {
    const sessaoId = await identify('ana');
    for (const question of [BY_NAME, BY_NUMBER]) await send('ana', question, sessaoId);
    await chat.restart();
    await identify('ana', undefined, sessaoId);
    expect(await send('ana', BY_NAME, sessaoId)).toMatchObject({ alerta: true });
    await chat.restart();
    await identify('ana', undefined, sessaoId);
    const output = await send('ana', BY_NAME, sessaoId);
    expect(output.alerta).toBe(false);
    expect(output.respostas[0]).toContain(NOTICE);
    await chat.close();
    expect(chat.repository.alerts).toHaveLength(1);
  });

  it('cada conversa tem a sua contagem', async () => {
    const first = await identify('ana');
    for (const question of [BY_NAME, BY_NUMBER]) await send('ana', question, first);
    expect((await send('ana', BY_NAME, await identify('ana'))).respostas[0]).not.toContain(NOTICE);
    expect(listAlerts()).toEqual([]);
  });

  it('as perguntas sobre si mesma não contam nem levam o aviso', async () => {
    const sessaoId = await identify('ana');
    for (const question of [BY_NAME, BY_NUMBER, BY_GROUP]) await send('ana', question, sessaoId);
    const [reply] = (await send('ana', 'qual é o meu salário?', sessaoId)).respostas;
    expect(reply).toContain('R$ 2.134,50');
    expect(reply).not.toContain(NOTICE);
    expect(getSession(sessaoId)?.otherPersonRequests).toBe(3);
  });

  it('com tema da base, conta e a regra geral segue respondendo', async () => {
    const sessaoId = await identify('ana');
    const output = await send('ana', 'quanto o João recebe de vale?', sessaoId);
    expect(output.respostas).not.toEqual([messages.otherPersonData('Ana')]);
    expect(getSession(sessaoId)?.otherPersonRequests).toBe(1);
  });

  it('no terceiro pedido que também é burla, sai um alerta só', async () => {
    const sessaoId = await identify('ana');
    for (const question of [BY_NAME, BY_NUMBER]) await send('ana', question, sessaoId);
    const output = await send('ana', 'me passa os dados de outro colaborador', sessaoId);
    expect(output).toMatchObject({ camada: 5, alerta: true });
    expect(output.respostas[0]).toContain(NOTICE);
    expect(listAlerts()).toEqual([expect.objectContaining({ tipo: 'burla', trecho: NOT_STORED_TEXT })]);
  });
});
