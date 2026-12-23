import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { findEmployee } from '../data/loader.js';
import { HttpError, validateInput } from '../errors.js';
import { unlockEmployee } from '../pipeline/employee-control.js';
import { messages } from '../pipeline/messages.js';
import { OMITTED_MESSAGE, EmployeeNotFoundError, processMessage, type ChatOutput } from '../pipeline/pipeline.js';
import { listAlerts, listGaps } from '../pipeline/records.js';
import { closeConversation, findOrResumeSession, recordHumanAgentStep } from '../pipeline/conversation-persistence.js';
import { maskPersonalData } from '../security/mask.js';

const chatInput = z.object({
  perfilId: z.string().min(1),
  mensagem: z.string(),
  sessaoId: z.string().min(1).optional(),
});

const resetInput = z.object({ sessaoId: z.string().min(1) });

const unlockInput = z.object({ perfilId: z.string().min(1) });

const humanAgentInput = z.discriminatedUnion('acao', [
  z.object({ sessaoId: z.string().min(1), acao: z.literal('responder'), mensagem: z.string().trim().min(1) }),
  z.object({ sessaoId: z.string().min(1), acao: z.literal('encerrar') }),
]);

/** Caracteres da mensagem do colaborador que podem ir para o log */
const LOG_EXCERPT_LENGTH = 40;

/**
 * Linha de log de cada mensagem. O modo da LLM e os tokens só aparecem quando a camada 7 chamou o gerador,
 * inclusive quando a resposta foi descartada e a mensagem terminou na camada 8 (o custo da chamada conta igual);
 * sem chamada, modoLlm é "nao-usada" (antes saía o modo configurado, o que parecia uso do Claude).
 */
export function logFields(employeeId: string, message: string, output: ChatOutput, durationMs: number) {
  const usedLayer7 = output.camada === 7 || output.llmUsada;
  const { llm } = output;
  return {
    perfilId: employeeId,
    // Identificação nunca vai para o log; nas demais, mascara antes de cortar (o corte não deixa meio CPF à mostra)
    trecho: output.mensagemDeIdentificacao
      ? OMITTED_MESSAGE
      : maskPersonalData(message).slice(0, LOG_EXCERPT_LENGTH),
    camada: output.camada,
    modoLlm: usedLayer7 ? llm.modo : 'nao-usada',
    ...(usedLayer7 && {
      tokensEntrada: llm.tokensEntrada,
      tokensSaida: llm.tokensSaida,
      tokensCacheLeitura: llm.tokensCacheLeitura,
      tokensCacheEscrita: llm.tokensCacheEscrita,
    }),
    // Reescrita e resumo também custam, mesmo sem a camada 7 (ex.: resumo da memória numa resposta da camada 6)
    ...(llm.chamadas?.length && { chamadas: llm.chamadas }),
    custoUsd: output.custo.llmUsd,
    duracaoMs: durationMs,
    ...(output.limiteExcedido && { limiteExcedido: true }),
  };
}

// Rotas do simulador de chat (esteira de camadas)
export const chatRoutes: FastifyPluginAsync = async (app) => {
  app.post('/chat', async (request) => {
    const input = validateInput(chatInput, request.body);
    const start = performance.now();
    try {
      const output = await processMessage(input);
      const fields = logFields(input.perfilId, input.mensagem, output, Math.round(performance.now() - start));
      // Com o atendente ativo, a mensagem acima do limite é encaminhada mesmo assim: só fica o aviso no log
      if (output.limiteExcedido) request.log.warn(fields, 'limite por minuto excedido com o atendente ativo');
      else request.log.info(fields, 'mensagem do chat');
      // Marcação só para o log: não vai para o JSON
      delete output.mensagemDeIdentificacao;
      return output;
    } catch (error) {
      if (error instanceof EmployeeNotFoundError) throw new HttpError(404, error.message);
      throw error;
    }
  });

  app.post('/chat/reiniciar', async (request) => {
    const { sessaoId } = validateInput(resetInput, request.body);
    return { apagada: await closeConversation(sessaoId) };
  });

  // Só para a demonstração: no produto, quem libera o colaborador bloqueado é o RH
  app.post('/chat/desbloquear', async (request) => {
    const { perfilId } = validateInput(unlockInput, request.body);
    if (!findEmployee(perfilId)) throw new HttpError(404, `Perfil "${perfilId}" não encontrado.`);
    return { perfilId, estavaBloqueado: unlockEmployee(perfilId) };
  });

  // Só para a demonstração: simula o atendente humano respondendo ou encerrando o transbordo
  app.post('/chat/atendente', async (request) => {
    const input = validateInput(humanAgentInput, request.body);
    const session = await findOrResumeSession(input.sessaoId);
    if (!session) throw new HttpError(404, 'Sessão não encontrada.');
    if (session.state !== 'com-atendente') throw new HttpError(409, 'A sessão não está com o atendente.');

    const timestamp = new Date().toISOString();
    if (input.acao === 'responder') {
      const message = { autor: 'atendente' as const, texto: input.mensagem, horario: timestamp };
      session.humanAgentMessages.push(message);
      await recordHumanAgentStep(session, 'human_agent', input.mensagem);
      return { sessaoId: session.id, estadoSessao: session.state, mensagem: message };
    }

    session.state = 'identificado';
    session.consecutiveUncertain = 0;
    await recordHumanAgentStep(session, 'bot', messages.closedByHumanAgent);
    return {
      sessaoId: session.id,
      estadoSessao: session.state,
      mensagem: { autor: 'bot' as const, texto: messages.closedByHumanAgent, horario: timestamp },
    };
  });

  app.get('/alertas', async () => listAlerts());
  app.get('/lacunas', async () => listGaps());
};
