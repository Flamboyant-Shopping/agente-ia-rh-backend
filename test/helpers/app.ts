import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { MemoryStateStorage } from '../../src/storage/memory-storage.js';
import { findEmployee } from '../../src/data/loader.js';
import { clearEmployeeControl } from '../../src/pipeline/employee-control.js';
import type { AnswerGenerator } from '../../src/pipeline/generator.js';
import { dailyBudget } from '../../src/pipeline/generator.js';
import type { ChatOutput } from '../../src/pipeline/pipeline.js';
import { clearRecords } from '../../src/pipeline/records.js';
import { clearSessions } from '../../src/pipeline/sessions.js';

// App de teste: um por arquivo, com sessões, alertas, lacunas, bloqueios e orçamento zerados antes de cada teste.
// Tudo via app.inject(): sem servidor, sem porta, sem rede e sem gravar o estado em disco (armazenamento em memória).

export interface OpcoesAppTeste {
  /** Gerador da camada 7 (ex.: ClaudeGenerator com cliente mockado); sem ele, o roteirizado */
  gerador?: AnswerGenerator;
}

/** Data de nascimento e dígitos do CPF certos do perfil, lidos de employees.json */
export function confirmacaoCerta(perfilId: string): string {
  const perfil = findEmployee(perfilId);
  if (!perfil?.cadastrado) throw new Error(`Perfil "${perfilId}" não é cadastrado`);
  return `${perfil.confirmacao.nascimento}, ${perfil.confirmacao.digitosCpf}`;
}

export function criarAppDeTeste(opcoes: OpcoesAppTeste = {}) {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false, gerador: opcoes.gerador, armazenamento: new MemoryStateStorage() });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    clearSessions();
    clearRecords();
    clearEmployeeControl();
    dailyBudget.reset();
  });

  const requisitar = (opcoesInject: InjectOptions) => app.inject(opcoesInject);

  async function enviar(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
    const resposta = await requisitar({ method: 'POST', url: '/api/chat', payload: { perfilId, mensagem, sessaoId } });
    expect(resposta.statusCode).toBe(200);
    return resposta.json() as ChatOutput;
  }

  /** Envia uma dúvida e a confirmação certa; devolve o sessaoId já identificado */
  async function identificar(perfilId: string, pergunta = 'oi'): Promise<string> {
    const { sessaoId } = await enviar(perfilId, pergunta);
    const confirmacao = await enviar(perfilId, confirmacaoCerta(perfilId), sessaoId);
    expect(confirmacao.estadoSessao).toBe('identificado');
    return sessaoId;
  }

  async function perguntar(perfilId: string, mensagem: string): Promise<ChatOutput> {
    return enviar(perfilId, mensagem, await identificar(perfilId));
  }

  async function listar<T>(url: string): Promise<T[]> {
    return (await requisitar({ method: 'GET', url })).json() as T[];
  }

  return {
    get app() {
      return app;
    },
    requisitar,
    enviar,
    identificar,
    perguntar,
    listar,
  };
}

/** Ids dos itens usados na resposta */
export const ids = (saida: ChatOutput) => (saida.itensUsados ?? []).map((item) => item.id);
