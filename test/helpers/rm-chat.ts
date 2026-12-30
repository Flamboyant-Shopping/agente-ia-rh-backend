import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { clearEmployeeControl } from '../../src/pipeline/employee-control.js';
import type { ChatOutput } from '../../src/pipeline/pipeline.js';
import { clearRecords } from '../../src/pipeline/records.js';
import { clearSessions } from '../../src/pipeline/sessions.js';
import type { EmployeeKey, RmSourceKind } from '../../src/rm/rm-source.js';
import { SimulatedRmSource, type SimulatedPerson } from '../../src/rm/simulated-source.js';
import { MemoryStateStorage } from '../../src/storage/memory-storage.js';
import { confirmacaoCerta } from './app.js';
import { montarGeradorFalso } from './fake-chat.js';
import { MemoryConversationRepository } from './memory-conversations.js';
import { MemoryPublishedKnowledge } from './memory-published-knowledge.js';
import { MemoryRecordsRepository } from './memory-records.js';
import { MemoryRetentionRepository } from './memory-retention.js';
import { observedRmSource } from './rm-source.js';

/** Conversas pelo POST /api/chat com o RM simulado, o banco em memória e o Claude falso. Tudo começa vazio em cada teste */
export function createRmChat() {
  const { gerador, resposta, texto } = montarGeradorFalso(
    {
      resposta: async () => ({
        resposta: 'Resposta do Claude.',
        tema: 'Vale Alimentação / Refeição',
        confianca: 0.9,
        itensUsados: ['va-admissao-valor'],
      }),
      texto: async () => 'Quanto custa a segunda via do cartão do vale?',
    },
    { callsPerMinute: 1000 },
  );

  let app: FastifyInstance | undefined;
  let kind: RmSourceKind = 'simulated';
  let source = new SimulatedRmSource();
  let repository = new MemoryConversationRepository();
  let stateStorage = new MemoryStateStorage();
  let keys: EmployeeKey[] = [];

  async function start() {
    const records = new MemoryRecordsRepository(repository);
    app = await buildApp({
      logger: false,
      gerador,
      armazenamento: stateStorage,
      rmSource: observedRmSource(kind, (key) => void keys.push(key), source),
      database: {
        url: 'postgresql://agente_rh_app:falsa@db-falso:5432/agente_rh',
        createClient: async () => ({
          $queryRaw: async () => {},
          $disconnect: async () => {},
          conversations: repository,
          records,
          retention: new MemoryRetentionRepository(records),
          knowledge: new MemoryPublishedKnowledge(),
        }),
      },
    });
  }

  /** Fecha o app e, com isso, espera as gravações */
  async function close() {
    await app?.close();
    app = undefined;
  }

  /** Esquece o que estava na memória do processo */
  async function restart(nextKind = kind) {
    await close();
    clearSessions();
    clearEmployeeControl();
    kind = nextKind;
    await start();
  }

  /** Sobe de novo com outras pessoas no cadastro */
  async function usePeople(...people: SimulatedPerson[]) {
    source = new SimulatedRmSource(people);
    await restart();
  }

  async function send(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
    const response = await app!.inject({ method: 'POST', url: '/api/chat', payload: { perfilId, mensagem, sessaoId } });
    expect(response.statusCode).toBe(200);
    return response.json() as ChatOutput;
  }

  async function identify(perfilId: string, verification = confirmacaoCerta(perfilId), sessaoId?: string): Promise<string> {
    const { sessaoId: id } = await send(perfilId, 'oi', sessaoId);
    expect(await send(perfilId, verification, id)).toMatchObject({ sessaoId: id, estadoSessao: 'identificado' });
    return id;
  }

  beforeEach(async () => {
    clearSessions();
    clearEmployeeControl();
    clearRecords();
    resposta.mockClear();
    texto.mockClear();
    kind = 'simulated';
    source = new SimulatedRmSource();
    repository = new MemoryConversationRepository();
    stateStorage = new MemoryStateStorage();
    keys = [];
    await start();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await close();
  });

  return {
    /** Coligada e chapa de cada consulta aos dados da pessoa */
    get keys() {
      return keys;
    },
    get source() {
      return source;
    },
    get repository() {
      return repository;
    },
    sentToClaude: () =>
      JSON.stringify([...resposta.mock.calls, ...texto.mock.calls].map(([sent]) => sent.map(({ content }) => content))),
    close,
    restart,
    usePeople,
    send,
    identify,
  };
}
