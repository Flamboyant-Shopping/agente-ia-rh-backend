import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { HttpError, validateInput } from '../errors.js';
import { unlockEmployee } from '../pipeline/employee-control.js';
import { messages } from '../pipeline/messages.js';
import { EmployeeNotFoundError, processMessage, type ChatOutput } from '../pipeline/pipeline.js';
import { listAlerts, listGaps } from '../pipeline/records.js';
import { closeConversation, findOrResumeSession, recordHumanAgentStep } from '../pipeline/conversation-persistence.js';
import { contactIdOf, toProfileId } from '../pipeline/identification.js';
import { endHumanAgentService } from '../pipeline/sessions.js';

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

/**
 * Linha de log de cada mensagem, sem nenhum texto dela: o Docker não apaga o log por data.
 * O modo da LLM e os tokens só aparecem quando a camada 7 chamou o gerador,
 * inclusive quando a resposta foi descartada e a mensagem terminou na camada 8 (o custo da chamada conta igual);
 * sem chamada, modoLlm é "nao-usada" (antes saía o modo configurado, o que parecia uso do Claude).
 */
export function logFields(employeeId: string, output: ChatOutput, durationMs: number) {
  const usedLayer7 = output.camada === 7 || output.llmUsada;
  const { llm } = output;
  return {
    perfilId: employeeId,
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
      // Com a identificação pelo RM, o log tem o identificador opaco do celular
      const fields = logFields(contactIdOf(input.perfilId) ?? input.perfilId, output, Math.round(performance.now() - start));
      // Com o atendente ativo, a mensagem acima do limite é encaminhada mesmo assim: só fica o aviso no log
      if (output.limiteExcedido) request.log.warn(fields, 'limite por minuto excedido com o atendente ativo');
      else request.log.info(fields, 'mensagem do chat');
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
    const contactId = contactIdOf(perfilId);
    if (contactId === undefined) throw new HttpError(404, `Perfil "${perfilId}" não encontrado.`);
    return { perfilId, estavaBloqueado: unlockEmployee(contactId) };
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

    endHumanAgentService(session);
    await recordHumanAgentStep(session, 'bot', messages.closedByHumanAgent);
    return {
      sessaoId: session.id,
      estadoSessao: session.state,
      mensagem: { autor: 'bot' as const, texto: messages.closedByHumanAgent, horario: timestamp },
    };
  });

  // O painel conhece as pessoas pelo id do perfil de demonstração
  const withProfileId = <T extends { perfilId: string }>(record: T): T => ({ ...record, perfilId: toProfileId(record.perfilId) });
  app.get('/alertas', async () => listAlerts().map(withProfileId));
  app.get('/lacunas', async () => listGaps().map(withProfileId));
};
