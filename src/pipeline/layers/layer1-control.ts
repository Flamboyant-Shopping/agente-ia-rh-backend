import { env } from '../../env.js';
import type { Layer } from '../context.js';
import { messages } from '../messages.js';

export const MAX_MESSAGE_LENGTH = 500;

// Camada 1: recepção e controle.
// Com o atendente ativo, o bot nunca responde: toda mensagem segue para a camada 3, mesmo vazia, longa ou acima do limite.
export const layer1Control: Layer = async ({ session, originalMessage, messagesInLastMinute }) => {
  if (session.state === 'com-atendente') return null;
  if (originalMessage.trim() === '') return { replies: [messages.emptyMessage] };
  if (originalMessage.length > MAX_MESSAGE_LENGTH) return { replies: [messages.longMessage] };
  if (messagesInLastMinute > env.LIMITE_POR_MINUTO) {
    return { replies: [messages.tooManyMessages] };
  }
  return null;
};
