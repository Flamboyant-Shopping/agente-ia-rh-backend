import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { knowledgeItems, parseKnowledge, topics, validateDataFile, checkTopics } from '../src/data/loader.js';
import type { KnowledgeItem, Topic } from '../src/domain/types.js';

// Validação dos JSON da pasta data na subida: mensagem com id e posição, e tema de cada item em topics.json

const schema = z.array(
  z.object({ id: z.string().min(1), revisadoEm: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD') }),
);

describe('validateDataFile', () => {
  it('a mensagem traz o id do item e a posição no array', () => {
    const dados = [
      { id: 'va-operadora', revisadoEm: '2026-01-10' },
      { id: 'va-valor', revisadoEm: '10/01/2026' },
    ];
    expect(() => validateDataFile('base.json', schema, dados)).toThrow(
      'Arquivo src/data/base.json fora do formato:\n- item va-valor [1].revisadoEm: use AAAA-MM-DD',
    );
  });

  it('em employees.json, o rótulo é "perfil"', () => {
    expect(() => validateDataFile('employees.json', schema, [{ id: 'bruno', revisadoEm: 'x' }], 'perfil')).toThrow(
      '- perfil bruno [0].revisadoEm',
    );
  });

  it('sem id válido, mostra só a posição; lista todos os campos inválidos', () => {
    const erro = () => validateDataFile('base.json', schema, [{ revisadoEm: 'x' }, { id: '', revisadoEm: '2026-01-10' }]);
    expect(erro).toThrow(
      /^Arquivo src\/data\/base\.json fora do formato:\n- \[0\]\.id: .+\n- \[0\]\.revisadoEm: use AAAA-MM-DD\n- \[1\]\.id: /,
    );
  });

  it('dados válidos voltam sem alteração', () => {
    const dados = [{ id: 'a', revisadoEm: '2026-01-10' }];
    expect(validateDataFile('base.json', schema, dados)).toEqual(dados);
  });
});

describe('parseKnowledge', () => {
  it('devolve uma cópia que ninguém altera, sem mexer nos dados recebidos', () => {
    const items = structuredClone(knowledgeItems) as KnowledgeItem[];
    const parsed = parseKnowledge(items, [...topics].reverse());
    expect(parsed).toEqual({ items: knowledgeItems, topics });
    items[0].variacoes.push('outra');
    expect(parsed.items[0].variacoes).not.toContain('outra');
    expect(() => (parsed.items as KnowledgeItem[]).pop()).toThrow(TypeError);
    expect(() => parsed.items[0].variacoes.push('outra')).toThrow(TypeError);
    expect(() => Object.assign(parsed.topics[0], { nome: 'Outro' })).toThrow(TypeError);
  });

  it.each([
    ['base vazia', []],
    ['id repetido', [knowledgeItems[0], knowledgeItems[0]]],
    ['campo faltando', [{ ...knowledgeItems[0], respostaAprovada: '' }]],
    ['tema que não existe', [{ ...knowledgeItems[0], tema: 'Inexistente' }]],
    ['dados que não são uma lista', { itens: knowledgeItems }],
  ])('%s é erro', (_caso, items) => {
    expect(() => parseKnowledge(items, topics)).toThrow('base.json');
  });
});

describe('checkTopics', () => {
  const item = (id: string, tema: string) => ({ ...knowledgeItems[0], id, tema }) as KnowledgeItem;
  const tema = (nome: string, termos?: string[]): Topic => ({ ordem: 1, nome, situacao: 'piloto', termos });

  it('a base e os temas reais passam', () => {
    expect(() => checkTopics(knowledgeItems, topics)).not.toThrow();
  });

  it('tema que não existe em topics.json falha com o id do item e o nome do tema', () => {
    expect(() =>
      checkTopics([item('va-x', 'Vale Refeicao')], [tema('Vale Alimentação / Refeição', ['vale'])]),
    ).toThrow(
      'Arquivo src/data/base.json com tema inválido:\n- item va-x [0] usa o tema "Vale Refeicao", que não existe em topics.json',
    );
  });

  it.each([
    ['sem o campo termos', undefined],
    ['com termos vazio', []],
  ])('tema %s falha', (_caso, termos) => {
    expect(() => checkTopics([item('day-off-1', 'Day Off')], [tema('Day Off', termos)])).toThrow(
      '- item day-off-1 [0] usa o tema "Day Off", que não tem termos em topics.json',
    );
  });

  it('junta todos os itens com problema numa só mensagem', () => {
    const temasTeste = [tema('Day Off')];
    expect(() => checkTopics([item('a', 'Day Off'), item('b', 'Inexistente')], temasTeste)).toThrow(
      /item a \[0\].*\n- item b \[1\]/,
    );
  });
});
