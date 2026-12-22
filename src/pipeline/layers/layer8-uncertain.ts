import type { Layer } from '../context.js';
import { hasMeaning } from '../conversation.js';
import { messages } from '../messages.js';
import { recordGap } from '../records.js';
import { maskPersonalData } from '../../security/mask.js';

export const UNCERTAIN_BEFORE_HANDOFF = 2;

// Camada 8: sem certeza. Registra a lacuna e, na segunda vez seguida, chama o atendente.
// Mensagem sem sentido identificável ("hmm", letras soltas) recebe "não entendi": não vira lacuna nem conta para o transbordo.
// Pergunta clara, ou que cita um assunto de Pessoas sem conteúdo na base (bônus, feriado...), recebe "sem informação" e vira lacuna.
export const layer8Uncertain: Layer = async ({ employee, session, message, text, ranking, omitName }) => {
  if (!employee.cadastrado) return null;
  const name = omitName ? undefined : employee.primeiroNome;
  const confidence = (await ranking())[0]?.similarity ?? 0;

  if (!hasMeaning(message, text)) return { replies: [messages.notUnderstood(name)], confidence };

  // GET /api/lacunas nunca mostra CPF, telefone ou data
  recordGap(employee.id, maskPersonalData(message));
  session.consecutiveUncertain += 1;

  if (session.consecutiveUncertain >= UNCERTAIN_BEFORE_HANDOFF) {
    session.state = 'com-atendente';
    session.consecutiveUncertain = 0;
    return { replies: [messages.autoHandoff(name)], handoff: true, confidence };
  }
  return { replies: [messages.noInformation(name)], confidence };
};
