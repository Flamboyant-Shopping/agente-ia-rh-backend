import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { conversationStateSchema } from '../src/database/conversation.js';
import { assembleKnowledgeBase, currentKnowledgeBase, setKnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { clearEmployeeControl } from '../src/pipeline/employee-control.js';
import type { ChatOutput } from '../src/pipeline/pipeline.js';
import { clearRecords } from '../src/pipeline/records.js';
import { clearSessions } from '../src/pipeline/sessions.js';
import { EXPIRED_REPLY, memoryFor } from '../src/rag/memory.js';
import { NOT_STORED_TEXT } from '../src/security/storable-text.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { confirmacaoCerta } from './helpers/app.js';
import { MemoryConversationRepository } from './helpers/memory-conversations.js';
import { MemoryPublishedKnowledge } from './helpers/memory-published-knowledge.js';
import { MemoryRecordsRepository } from './helpers/memory-records.js';
import { MemoryRetentionRepository } from './helpers/memory-retention.js';

// Conversas gravadas e retomadas pelas rotas, com o banco em memória. "Reiniciar a API" fecha o app, apaga tudo o que
// estava na memória do processo e sobe outro com o mesmo banco e o mesmo arquivo de estado.

const VALE = 'qual o valor do vale?';
const SEM_RESPOSTA = 'como funciona a PLR?';
const MINUTE = 60 * 1000;

let app: FastifyInstance;
let repository: MemoryConversationRepository;
let stateStorage: MemoryStateStorage;
let databaseUp: boolean;
let aberto = false;

async function subir() {
  aberto = true;
  app = await buildApp({
    logger: false,
    armazenamento: stateStorage,
    database: {
      url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
      createClient: async () => ({
        $queryRaw: async () => {
          if (!databaseUp) throw new Error('fora do ar');
        },
        $disconnect: async () => {},
        conversations: repository,
        records: new MemoryRecordsRepository(repository),
        retention: new MemoryRetentionRepository(new MemoryRecordsRepository(repository)),
        knowledge: new MemoryPublishedKnowledge(),
      }),
    },
  });
}

/** Fecha o app, se estiver aberto, e com isso espera as gravações */
async function fechar() {
  if (!aberto) return;
  aberto = false;
  await app.close();
}

/** Fecha o app e esquece tudo o que estava em memória */
async function derrubar() {
  await fechar();
  clearSessions();
  clearEmployeeControl();
}

async function reiniciarApi() {
  await derrubar();
  await subir();
}

const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api${url}`, payload });

async function enviar(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
  const resposta = await post('/chat', { perfilId, mensagem, sessaoId });
  expect(resposta.statusCode).toBe(200);
  return resposta.json() as ChatOutput;
}

async function identificar(perfilId: string, pergunta = 'oi'): Promise<string> {
  const { sessaoId } = await enviar(perfilId, pergunta);
  expect((await enviar(perfilId, confirmacaoCerta(perfilId), sessaoId)).estadoSessao).toBe('identificado');
  return sessaoId;
}

/** Envelhece a última mensagem gravada. Só tem efeito com a API fora do ar */
function envelhecer(sessaoId: string, minutos: number) {
  repository.conversations.get(sessaoId)!.lastMessageAt = new Date(Date.now() - minutos * MINUTE);
}

const estadoGravado = (sessaoId: string) => conversationStateSchema.parse(repository.conversations.get(sessaoId)?.state);

beforeEach(async () => {
  clearSessions();
  clearEmployeeControl();
  clearRecords();
  repository = new MemoryConversationRepository();
  stateStorage = new MemoryStateStorage();
  databaseUp = true;
  await subir();
});

afterEach(derrubar);

describe('retomada depois de um reinício', () => {
  it('a conversa continua identificada, na mesma sessão, com histórico, memória e última resposta', async () => {
    const sessaoId = await identificar('bruno', VALE);
    const antes = await memoryFor(sessaoId).turns();
    expect(antes).toHaveLength(1);
    await reiniciarApi();

    const depois = await enviar('bruno', 'obrigado', sessaoId);
    expect(depois).toMatchObject({ sessaoId, estadoSessao: 'identificado', camada: 4 });
    expect(await memoryFor(sessaoId).turns()).toEqual(antes);
    await fechar();
    expect(estadoGravado(sessaoId).history).toHaveLength(3);
    expect(estadoGravado(sessaoId).lastAnswer?.usedItemIds.length).toBeGreaterThan(0);
  });

  it('o prazo das respostas e o do resumo voltam: vencidos, não vão para o Claude', async () => {
    const base = currentKnowledgeBase();
    setKnowledgeBase(assembleKnowledgeBase(base, base.retriever, new Map([['va-valor', '2999-12-30']])));
    const sessaoId = await identificar('bruno', VALE);
    const memoria = memoryFor(sessaoId);
    memoria.summary = 'Perguntou sobre o vale.';
    memoria.summaryValidUntil = '2999-12-30';
    await enviar('bruno', 'ok', sessaoId);
    await reiniciarApi();
    await enviar('bruno', 'ok', sessaoId);

    const retomada = memoryFor(sessaoId);
    expect(retomada).not.toBe(memoria);
    expect((await retomada.turns())[0].validUntil).toBe('2999-12-30');
    expect(retomada.asOf('2999-12-30').summary).toBe('Perguntou sobre o vale.');
    expect(retomada.asOf('2999-12-31').summary).toBeUndefined();
    expect((await retomada.asOf('2999-12-31').turns())[0].replies).toEqual([EXPIRED_REPLY]);
  });

  it('o resumo da memória volta', async () => {
    const sessaoId = await identificar('bruno', VALE);
    memoryFor(sessaoId).summary = 'Perguntou sobre o vale.';
    await enviar('bruno', 'ok', sessaoId);
    await reiniciarApi();
    await enviar('bruno', 'ok', sessaoId);
    expect(memoryFor(sessaoId).summary).toBe('Perguntou sobre o vale.');
  });

  it('conversa gravada antes de guardar a versão dos itens: a pergunta volta, a resposta e o resumo não', async () => {
    const sessaoId = await identificar('bruno', VALE);
    memoryFor(sessaoId).summary = 'Perguntou sobre o vale.';
    await enviar('bruno', 'ok', sessaoId);
    await derrubar();
    const gravada = repository.conversations.get(sessaoId)!;
    const antigo = structuredClone(estadoGravado(sessaoId));
    for (const troca of antigo.memory) delete troca.itemVersions;
    delete antigo.summaryItemVersions;
    gravada.state = antigo;
    await subir();

    await enviar('bruno', 'ok', sessaoId);
    const [troca] = await memoryFor(sessaoId).turns();
    expect(troca).toMatchObject({ question: VALE, replies: [EXPIRED_REPLY] });
    expect(memoryFor(sessaoId).summary).toBeUndefined();
  });

  it('a dúvida pendente é respondida depois da confirmação', async () => {
    const { sessaoId } = await enviar('bruno', VALE);
    await reiniciarApi();
    const saida = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(saida).toMatchObject({ sessaoId, estadoSessao: 'identificado', camada: 6 });
  });

  it('a contagem de perguntas sem certeza continua: a segunda chama o atendente', async () => {
    const sessaoId = await identificar('bruno');
    expect((await enviar('bruno', SEM_RESPOSTA, sessaoId)).transbordo).toBe(false);
    await reiniciarApi();
    expect((await enviar('bruno', SEM_RESPOSTA, sessaoId)).transbordo).toBe(true);
  });

  it('o modo com atendente continua, para o colaborador e para o atendente', async () => {
    const sessaoId = await identificar('ana');
    await enviar('ana', 'quero falar com um atendente', sessaoId);
    await reiniciarApi();
    expect(repository.conversations.get(sessaoId)?.status).toBe('human_agent');

    const resposta = await post('/chat/atendente', { sessaoId, acao: 'responder', mensagem: 'Olá, Ana!' });
    expect(resposta.statusCode).toBe(200);
    expect(await enviar('ana', 'é sobre o vale', sessaoId)).toMatchObject({ camada: 3, respostas: [] });

    expect((await post('/chat/atendente', { sessaoId, acao: 'encerrar' })).statusCode).toBe(200);
    await fechar();
    expect(repository.conversations.get(sessaoId)?.status).toBe('bot');
    expect(repository.messagesOf(sessaoId).slice(-3).map(({ author, layer }) => [author, layer])).toEqual([
      ['human_agent', null],
      ['employee', 3],
      ['bot', null],
    ]);
  });

  it('o bloqueio por tentativas erradas continua valendo na conversa retomada', async () => {
    const sessaoId = await identificar('bruno');
    const outra = (await enviar('bruno', 'oi')).sessaoId;
    for (let i = 0; i < 3; i++) await enviar('bruno', '01/01/2000, 999', outra);
    await reiniciarApi();
    expect(await enviar('bruno', VALE, sessaoId)).toMatchObject({ camada: 2, estadoSessao: 'bloqueado' });
  });
});

describe('identificação vencida', () => {
  it('com menos de 30 minutos, a identificação é mantida', async () => {
    const sessaoId = await identificar('bruno');
    await derrubar();
    envelhecer(sessaoId, 29);
    await subir();
    expect(await enviar('bruno', VALE, sessaoId)).toMatchObject({ sessaoId, camada: 6 });
  });

  it('com 30 minutos, pede os dados de novo na mesma conversa e mantém o histórico', async () => {
    const sessaoId = await identificar('bruno', VALE);
    await derrubar();
    envelhecer(sessaoId, 30);
    await subir();

    const pedido = await enviar('bruno', 'e quando o vale cai na conta?', sessaoId);
    expect(pedido).toMatchObject({ sessaoId, camada: 2, estadoSessao: 'aguardando-confirmacao' });
    expect(await memoryFor(sessaoId).turns()).toHaveLength(1);

    const confirmacao = await enviar('bruno', confirmacaoCerta('bruno'), sessaoId);
    expect(confirmacao).toMatchObject({ sessaoId, estadoSessao: 'identificado' });
    expect(confirmacao.camada).toBeGreaterThan(2);
  });

  it('com o atendente, ele pode responder, e a conversa volta para ele depois da nova confirmação', async () => {
    const sessaoId = await identificar('ana');
    await enviar('ana', 'quero falar com um atendente', sessaoId);
    await derrubar();
    envelhecer(sessaoId, 45);
    await subir();

    expect((await post('/chat/atendente', { sessaoId, acao: 'responder', mensagem: 'Olá!' })).statusCode).toBe(200);
    // Outro reinício logo depois da mensagem do atendente não dispensa a confirmação
    await reiniciarApi();
    expect(await enviar('ana', 'é sobre o meu plano de saúde', sessaoId)).toMatchObject({
      camada: 2,
      estadoSessao: 'aguardando-confirmacao',
    });
    const confirmacao = await enviar('ana', confirmacaoCerta('ana'), sessaoId);
    expect(confirmacao).toMatchObject({ camada: 3, estadoSessao: 'com-atendente' });
    expect(confirmacao.respostas).toEqual(['Obrigado, Ana! Dados confirmados.']);
  });
});

describe('conversas que não são retomadas', () => {
  it('colaborador diferente: sessão nova, e a conversa original fica como estava', async () => {
    const sessaoId = await identificar('bruno', VALE);
    await reiniciarApi();
    const saida = await enviar('ana', 'oi', sessaoId);
    expect(saida.sessaoId).not.toBe(sessaoId);
    expect(saida.estadoSessao).toBe('aguardando-confirmacao');
    expect((await enviar('bruno', 'ok', sessaoId)).sessaoId).toBe(sessaoId);
  });

  it.each(['reiniciar', 'sair'])('encerrada por "%s": fica gravada e não volta', async (como) => {
    const sessaoId = await identificar('bruno', VALE);
    if (como === 'sair') await enviar('bruno', 'sair', sessaoId);
    else expect((await post('/chat/reiniciar', { sessaoId })).json()).toEqual({ apagada: true });

    // Nem antes nem depois do reinício
    expect((await enviar('bruno', 'oi', sessaoId)).sessaoId).not.toBe(sessaoId);
    await reiniciarApi();
    expect((await enviar('bruno', 'oi', sessaoId)).sessaoId).not.toBe(sessaoId);
    expect(repository.conversations.get(sessaoId)?.status).toBe('closed');
    expect(repository.messagesOf(sessaoId).length).toBeGreaterThan(0);
    expect(estadoGravado(sessaoId).memory).toHaveLength(1);
  });

  it('reiniciar encerra também a conversa que só está no banco', async () => {
    const sessaoId = await identificar('bruno');
    await reiniciarApi();
    expect((await post('/chat/reiniciar', { sessaoId })).json()).toEqual({ apagada: true });
    expect((await post('/chat/reiniciar', { sessaoId })).json()).toEqual({ apagada: false });
    await fechar();
    expect(repository.conversations.get(sessaoId)?.status).toBe('closed');
  });
});

describe('banco fora do ar ou com falha', () => {
  it('fora do ar, o atendimento segue em memória; quando volta, a conversa ativa é gravada inteira', async () => {
    await derrubar();
    databaseUp = false;
    await subir();
    const sessaoId = await identificar('bruno', VALE);
    expect((await enviar('bruno', VALE, sessaoId)).camada).toBe(6);
    expect(repository.conversations.size).toBe(0);

    databaseUp = true;
    // A primeira nova tentativa de conexão acontece em cerca de 1 segundo
    await expect.poll(() => repository.messagesOf(sessaoId).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(5);
    await reiniciarApi();
    expect(await enviar('bruno', VALE, sessaoId)).toMatchObject({ sessaoId, camada: 6 });
  }, 15_000);

  it('fora do ar, um sessaoId que não está em memória vira sessão nova', async () => {
    const sessaoId = await identificar('bruno');
    await derrubar();
    databaseUp = false;
    await subir();
    expect((await enviar('bruno', 'oi', sessaoId)).sessaoId).not.toBe(sessaoId);
  });

  it('falha ao gravar não muda a resposta, e as mensagens vão na gravação seguinte', async () => {
    repository.saveError = new Error('falha');
    const sessaoId = await identificar('bruno', VALE);
    repository.saveError = undefined;
    await enviar('bruno', 'ok', sessaoId);
    await fechar();
    expect(repository.messagesOf(sessaoId).map(({ author }) => author)).toEqual(['bot', 'employee', 'bot', 'employee', 'bot']);
  });
});

describe('o que é gravado', () => {
  it('mensagens em ordem, com autor, camada e tema; a dúvida entra no lugar da confirmação', async () => {
    const sessaoId = await identificar('bruno', VALE);
    await fechar();
    const [pedido, duvida, resposta] = repository.messagesOf(sessaoId);
    expect(pedido).toMatchObject({ author: 'bot', layer: 2 });
    expect(duvida).toMatchObject({ author: 'employee', text: VALE, layer: 6 });
    expect(resposta).toMatchObject({ author: 'bot', layer: 6, topic: duvida.topic });
    expect(resposta.topic).toBeTruthy();
    expect(repository.conversations.get(sessaoId)).toMatchObject({ employeeId: 'bruno', channel: 'simulator', status: 'bot' });
  });

  it('o texto do colaborador é gravado mascarado', async () => {
    const sessaoId = await identificar('bruno');
    await enviar('bruno', 'qual o valor do vale? meu telefone é (62) 99999-8888', sessaoId);
    await fechar();
    const gravado = JSON.stringify([repository.messagesOf(sessaoId), estadoGravado(sessaoId)]);
    expect(gravado).toContain('[TELEFONE]');
    expect(gravado).not.toContain('99999-8888');
  });

  it('dado de confirmação depois da identificação vira um registro com texto fixo, que não volta para a memória', async () => {
    const sessaoId = await identificar('bruno', VALE);
    await enviar('bruno', 'os dígitos do meu cpf são 123, qual o valor do vale?', sessaoId);
    await reiniciarApi();
    const registros = repository.messagesOf(sessaoId).filter(({ text }) => text === NOT_STORED_TEXT);
    // Só o da mensagem posterior: a da confirmação continua sem registro nenhum
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ author: 'employee', layer: null, topic: null });
    expect(registros[0].createdAt).toBeInstanceOf(Date);

    await enviar('bruno', 'ok', sessaoId);
    expect((await memoryFor(sessaoId).turns()).map(({ question }) => question)).toEqual([VALE]);
    await fechar();
    expect(JSON.stringify(estadoGravado(sessaoId))).not.toContain(NOT_STORED_TEXT);
  });

  it('nenhum dado de confirmação é gravado, em nenhuma situação', async () => {
    // Dados já na primeira mensagem, confirmação errada, certa, longa demais (camada 1) e repetida depois
    const { sessaoId } = await enviar('bruno', 'meus dados são 12/03/1990, 123, qual o valor do vale?');
    await enviar('bruno', 'nasci em 12 de março de 1990, queria saber do vale', sessaoId);
    await enviar('bruno', '13/04/1991, 999', sessaoId);
    await enviar('bruno', `12/03/1990, 123 ${'x'.repeat(500)}`, sessaoId);
    await enviar('bruno', '12/03/1990, 123', sessaoId);
    await enviar('bruno', '12/03/1990, 123', sessaoId);
    await enviar('bruno', 'os dígitos do meu cpf são 123, certo?', sessaoId);
    await fechar();

    const { state, summary } = repository.conversations.get(sessaoId)!;
    const gravado = JSON.stringify([state, summary, repository.messagesOf(sessaoId).map(({ text }) => text)]);
    for (const dado of [/12\/03/, /1990/, /de março/, /(?<!\d)123(?!\d)/, /13\/04/, /1991/, /(?<!\d)999(?!\d)/, /\[DATA\]/]) {
      expect(gravado).not.toMatch(dado);
    }
  });
});
