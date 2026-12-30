import type { Layer } from '../context.js';
import { hasMeaning } from '../conversation.js';
import { messages } from '../messages.js';
import { recordGap } from '../records.js';
import { withOwnName } from '../../security/own-name.js';

export const UNCERTAIN_BEFORE_HANDOFF = 2;

// Camada 8: sem certeza. Registra a lacuna e, na segunda vez seguida, chama o atendente.
// Mensagem sem sentido identificável ("hmm", letras soltas) recebe "não entendi": não vira lacuna nem conta para o transbordo.
// Pergunta clara, ou que cita um assunto de Pessoas sem conteúdo na base (bônus, feriado...), recebe "sem informação" e vira lacuna.
export const layer8Uncertain: Layer = async (context) => {
  const { employee, session, message, originalMessage, text, ranking, omitName, wasPending = false, knowledge } = context;
  if (!employee.cadastrado) return null;
  const name = omitName ? undefined : employee.primeiroNome;
  const confidence = (await ranking())[0]?.similarity ?? 0;

  if (!hasMeaning(message, text, knowledge.topicKeywords)) {
    const reply = messages.notUnderstood(name);
    // Da segunda vez seguida em diante, oferece o atendente. A última resposta vem do histórico, que volta do banco
    const lastReply = session.history.at(-1)?.replies.at(-1);
    const isRepeated = lastReply && withOwnName(lastReply, employee).startsWith(messages.notUnderstood(employee.primeiroNome));
    return { replies: [isRepeated ? `${reply} ${messages.notUnderstoodOffer}` : reply], confidence };
  }

  // GET /api/lacunas nunca mostra CPF, telefone ou data.
  // O texto original decide: pergunta que veio com dados de confirmação não é registrada
  // Com uma confirmação pedida e ainda não feita, vale a mesma regra rígida
  recordGap(session, employee, originalMessage, wasPending || session.heldQuestion !== undefined);
  session.consecutiveUncertain += 1;

  if (session.consecutiveUncertain >= UNCERTAIN_BEFORE_HANDOFF) {
    session.state = 'com-atendente';
    session.consecutiveUncertain = 0;
    return { replies: [messages.autoHandoff(name)], handoff: true, confidence };
  }
  return { replies: [messages.noInformation(name)], confidence };
};
