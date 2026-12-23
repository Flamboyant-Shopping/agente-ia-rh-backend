import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { MemoryStateStorage } from '../src/storage/memory-storage.js';
import { employees } from '../src/data/loader.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ logger: false, armazenamento: new MemoryStateStorage() });
});

afterAll(async () => {
  await app.close();
});

describe('robustez', () => {
  it('rota inexistente devolve 404 em JSON', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/api/nao-existe' });
    expect(resposta.statusCode).toBe(404);
    expect(resposta.json()).toEqual({ erro: 'Rota não encontrada.' });
  });

  it('entrada inválida devolve 400 com a mensagem do campo', async () => {
    const resposta = await app.inject({ method: 'POST', url: '/api/chat', payload: { mensagem: 'oi' } });
    expect(resposta.statusCode).toBe(400);
    const corpo = resposta.json();
    expect(Object.keys(corpo)).toEqual(['erro']);
    expect(corpo.erro).toContain('perfilId');
  });

  it('JSON malformado devolve 400 sem detalhes internos', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/api/chat',
      headers: { 'content-type': 'application/json' },
      payload: '{ perfilId: ',
    });
    expect(resposta.statusCode).toBe(400);
    expect(resposta.json()).toEqual({ erro: 'O corpo da requisição não é um JSON válido.' });
  });

  it('corpo acima de 10 KB é recusado', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { perfilId: 'bruno', mensagem: 'a'.repeat(11 * 1024) },
    });
    expect(resposta.statusCode).toBe(413);
    expect(resposta.json().erro).toContain('10 KB');
  });

  it('nenhuma rota devolve dados de confirmação', async () => {
    const nascimentos = employees.flatMap((perfil) => (perfil.cadastrado ? [perfil.confirmacao.nascimento] : []));
    const chat = await app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId: 'bruno', mensagem: 'oi' } });
    const respostas = [
      chat,
      ...(await Promise.all(
        ['/api/health', '/api/perfis', '/api/base', '/api/base?perfilId=bruno', '/api/temas', '/api/alertas', '/api/lacunas'].map(
          (url) => app.inject({ method: 'GET', url }),
        ),
      )),
    ];
    for (const resposta of respostas) {
      expect(resposta.body).not.toContain('"confirmacao"');
      expect(resposta.body).not.toContain('digitosCpf');
      for (const nascimento of nascimentos) expect(resposta.body).not.toContain(nascimento);
    }
  });
});
