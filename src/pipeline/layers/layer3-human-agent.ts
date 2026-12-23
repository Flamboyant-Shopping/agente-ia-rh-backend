import type { Layer } from '../context.js';
import { messages } from '../messages.js';
import { alertMisconduct } from './layer5-safety.js';

// Camada 3: atendimento humano ativo (simulado)
export const layer3HumanAgent: Layer = async ({ employee, session, message, text }) => {
  if (session.state !== 'com-atendente' || !employee.cadastrado) return null;

  if (text === 'encerrar atendimento') {
    session.state = 'identificado';
    session.consecutiveUncertain = 0;
    return { replies: [messages.humanAgentSessionClosed(employee.primeiroNome)] };
  }
  // A mensagem vai para o atendente de qualquer forma; a verificação da camada 5 só gera o alerta ao RH
  const alert = alertMisconduct(employee.id, text, message) !== null;
  // Com o atendente ativo, o bot nunca fala por cima dele: a mensagem é só encaminhada
  return { replies: [], alert };
};
