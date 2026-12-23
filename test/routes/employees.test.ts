import { describe, expect, it } from 'vitest';
import { employees } from '../../src/data/loader.js';
import { criarAppDeTeste } from '../helpers/app.js';

// Casos cobertos:
// - 200 com os 5 perfis
// - nenhum perfil tem confirmacao, nascimento ou digitosCpf (varrendo o JSON inteiro, inclusive os valores)

const teste = criarAppDeTeste();

describe('GET /api/perfis', () => {
  it('responde 200 com os 5 perfis', async () => {
    const resposta = await teste.requisitar({ method: 'GET', url: '/api/perfis' });
    expect(resposta.statusCode).toBe(200);
    const lista = resposta.json() as { id: string }[];
    expect(lista.map((perfil) => perfil.id)).toEqual(['ana', 'bruno', 'carla', 'diego', 'nao-cadastrado']);
  });

  it('nenhum perfil expõe os dados de confirmação', async () => {
    const corpo = (await teste.requisitar({ method: 'GET', url: '/api/perfis' })).body;
    for (const campo of ['confirmacao', 'nascimento', 'digitosCpf']) expect(corpo).not.toContain(`"${campo}"`);
    for (const perfil of employees) {
      if (!perfil.cadastrado) continue;
      expect(corpo).not.toContain(perfil.confirmacao.nascimento);
      expect(corpo).not.toContain(`"${perfil.confirmacao.digitosCpf}"`);
    }
  });
});
