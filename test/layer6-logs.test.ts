import { describe, expect, it } from 'vitest';
import { findEmployee, knowledgeItems } from '../src/data/loader.js';
import type { RegisteredEmployee } from '../src/domain/types.js';
import { currentKnowledgeBase } from '../src/knowledge/knowledge-base.js';
import { layer6Approved } from '../src/pipeline/layers/layer6-approved.js';
import type { Context } from '../src/pipeline/context.js';
import { mentionsTopic } from '../src/pipeline/conversation.js';
import { ScriptedGenerator } from '../src/pipeline/generator.js';
import { normalizeText } from '../src/pipeline/normalize.js';
import { env } from '../src/env.js';
import { clearEmployeeControl, recordMessage } from '../src/pipeline/employee-control.js';
import { processMessage, type ChatOutput } from '../src/pipeline/pipeline.js';
import { getOrCreateSession } from '../src/pipeline/sessions.js';
import { ConversationMemory } from '../src/rag/memory.js';
import { logFields } from '../src/routes/chat.js';

// Trava de tema da camada 6 e campos do log do chat

const bruno = findEmployee('bruno') as RegisteredEmployee;
const vaValor = knowledgeItems.find((item) => item.id === 'va-valor')!;

/** Contexto com o item do valor do vale em 1º lugar e similaridade máxima */
function contextoPara(mensagem: string): Context {
  const sessao = getOrCreateSession(bruno.id);
  sessao.state = 'identificado';
  return {
    employee: bruno,
    session: sessao,
    message: mensagem,
    originalMessage: mensagem,
    onlyVerificationData: false,
    text: normalizeText(mensagem),
    omitName: false,
    messagesInLastMinute: 1,
    generator: new ScriptedGenerator(),
    knowledge: currentKnowledgeBase(),
    ranking: async () => [{ item: vaValor, similarity: 1 }],
    thresholds: { approved: 0.55, generated: 0.25 },
    memory: new ConversationMemory(),
    rankingWithContext: false,
    llmCostUsd: 0,
    llmCalls: [],
  };
}

describe('camada 6: trava de tema', () => {
  it('sem o tema do item na pergunta, não há resposta pronta e o item vai como principal para a camada 7', async () => {
    const contexto = contextoPara('Qual é o valor do meu salário?');
    expect(await layer6Approved(contexto)).toBeNull();
    expect(contexto.mainItem?.id).toBe('va-valor');
  });

  it('com o tema do item na pergunta, devolve a resposta aprovada', async () => {
    const resultado = await layer6Approved(contextoPara('qual o valor do vale?'));
    expect(resultado?.usedItems?.map((item) => item.id)).toEqual(['va-valor']);
  });

  it.each([
    ['qual o valor do vale?', 'Vale Alimentação / Refeição', true],
    ['quanto cai no vr', 'Vale Alimentação / Refeição', true],
    ['qual o valor do meu salario', 'Vale Alimentação / Refeição', false],
    ['qual meu convenio medico', 'Plano de Saúde', true],
    ['qual meu convenio medico', 'Vale Alimentação / Refeição', false],
    ['valeu', 'Vale Alimentação / Refeição', false],
    ['qualquer coisa', 'Vale Transporte', true],
  ])('"%s" cita o tema "%s": %s', (texto, tema, esperado) => {
    expect(mentionsTopic(normalizeText(texto), tema, currentKnowledgeBase().topicKeywords)).toBe(esperado);
  });
});

describe('log do chat', () => {
  const saida = (camada: number) =>
    ({
      camada,
      custo: { mensagensBot: 1, llmUsd: camada === 7 ? 0.0006 : 0 },
      llm: { modo: 'claude', modelo: 'claude-haiku-5-5', tokensEntrada: 100, tokensSaida: 20 },
    }) as unknown as ChatOutput;

  it('fora da camada 7, modoLlm é "nao-usada" e não há tokens', () => {
    const campos = logFields('bruno', saida(6), 12);
    expect(campos).toMatchObject({ camada: 6, modoLlm: 'nao-usada', custoUsd: 0 });
    expect(campos).not.toHaveProperty('tokensEntrada');
  });

  it('na camada 7, registra o modo e os tokens', () => {
    const campos = logFields('bruno', saida(7), 900);
    expect(campos).toMatchObject({ camada: 7, modoLlm: 'claude', tokensEntrada: 100, tokensSaida: 20 });
  });

  it('nenhum texto da conversa vai para o log: nem a pergunta, nem a reescrita, nem a resposta', async () => {
    clearEmployeeControl();
    const { sessaoId } = await processMessage({ perfilId: 'bruno', mensagem: 'oi' });
    const { nascimento, digitosCpf } = bruno.confirmacao;
    await processMessage({ perfilId: 'bruno', mensagem: `${nascimento}, ${digitosCpf}`, sessaoId });
    const mensagem = 'qual o valor do vale? cpf 123.456.789-09 tel (62) 99999-1234';
    const resposta = await processMessage({ perfilId: 'bruno', mensagem, sessaoId });
    const campos = logFields('bruno', { ...resposta, perguntaReescrita: mensagem }, 5);
    expect(campos).not.toHaveProperty('trecho');
    const linha = JSON.stringify(campos);
    for (const texto of ['vale', '123.456', '99999', resposta.respostas[0]]) expect(linha).not.toContain(texto);
  });

  it('confirmação com dúvida pendente também fica fora do log, mesmo terminando em outra camada', async () => {
    clearEmployeeControl();
    const { sessaoId } = await processMessage({ perfilId: 'bruno', mensagem: 'qual o valor do vale?' });
    const { nascimento, digitosCpf } = bruno.confirmacao;
    const confirmacao = `${nascimento}, ${digitosCpf}`;
    const resposta = await processMessage({ perfilId: 'bruno', mensagem: confirmacao, sessaoId });

    expect(resposta.camada).not.toBe(2);
    const campos = logFields('bruno', resposta, 5);
    expect(JSON.stringify(campos)).not.toContain(nascimento);
  });

  describe('confirmação que para na camada 1 ou é repetida depois', () => {
    const { nascimento, digitosCpf } = bruno.confirmacao;
    const confirmacao = `${nascimento}, ${digitosCpf}`;

    /** Envia a mensagem e confere que a linha do log não tem os dados */
    async function conferirLog(mensagem: string, sessaoId: string, camada?: number) {
      const resposta = await processMessage({ perfilId: 'bruno', mensagem, sessaoId });
      if (camada !== undefined) expect(resposta.camada).toBe(camada);
      // Duração 0: outro número não pode coincidir com os dígitos
      const campos = logFields('bruno', resposta, 0);
      expect(JSON.stringify(campos)).not.toContain(nascimento);
      expect(JSON.stringify(campos)).not.toContain(digitosCpf);
    }

    it('acima do limite por minuto', async () => {
      clearEmployeeControl();
      const { sessaoId } = await processMessage({ perfilId: 'bruno', mensagem: 'oi' });
      for (let i = 0; i < env.LIMITE_POR_MINUTO; i++) recordMessage('bruno');
      await conferirLog(confirmacao, sessaoId, 1);
      clearEmployeeControl();
    });

    it('com mais de 500 caracteres', async () => {
      clearEmployeeControl();
      const { sessaoId } = await processMessage({ perfilId: 'bruno', mensagem: 'oi' });
      await conferirLog(`${confirmacao} ${'x'.repeat(500)}`, sessaoId, 1);
    });

    it('repetida depois da identificação', async () => {
      clearEmployeeControl();
      const { sessaoId } = await processMessage({ perfilId: 'bruno', mensagem: 'oi' });
      await processMessage({ perfilId: 'bruno', mensagem: confirmacao, sessaoId });
      await conferirLog(confirmacao, sessaoId);
    });
  });
});
