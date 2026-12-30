import type { Layer } from '../context.js';
import { messages } from '../messages.js';
import { endHumanAgentService } from '../sessions.js';
import { alertMisconduct } from './layer5-safety.js';

// Camada 3: atendimento humano ativo (simulado)
export const layer3HumanAgent: Layer = async (context) => {
  const { employee, session, text } = context;
  // Sem cadastro, só quem o agente não conseguiu identificar (camada 2)
  if (session.state !== 'com-atendente' || (!employee.cadastrado && !session.unverifiedHandoff)) return null;

  if (text === 'encerrar atendimento') {
    endHumanAgentService(session);
    return {
      replies: [employee.cadastrado ? messages.humanAgentSessionClosed(employee.primeiroNome) : messages.closedByHumanAgent],
    };
  }
  // A mensagem vai para o atendente de qualquer forma; a verificação da camada 5 só gera o alerta ao RH
  const alert = alertMisconduct(context) !== null;
  // Com o atendente ativo, o bot nunca fala por cima dele: a mensagem é só encaminhada
  return { replies: [], alert };
};
