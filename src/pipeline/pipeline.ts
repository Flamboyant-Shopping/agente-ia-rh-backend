import { findEmployee } from '../data/loader.js';
import type { Employee, KnowledgeItem } from '../domain/types.js';
import { currentKnowledgeBase, type KnowledgeBase } from '../knowledge/knowledge-base.js';
import { earliestDay, isContentTurn, memoryFor, type MemoryView } from '../rag/memory.js';
import { needsRewrite, rewriteQuestion } from '../rag/rewrite.js';
import { passesGenerated, type RankedItem } from './search.js';
import { layer1Control } from './layers/layer1-control.js';
import { layer2Identification } from './layers/layer2-identification.js';
import { layer3HumanAgent } from './layers/layer3-human-agent.js';
import { layer4Commands } from './layers/layer4-commands.js';
import { layer5Safety } from './layers/layer5-safety.js';
import { layer6Approved } from './layers/layer6-approved.js';
import { layer7Generated } from './layers/layer7-generated.js';
import { layer8Uncertain } from './layers/layer8-uncertain.js';
import { asksAboutAnotherSubject, findAdmission } from './admission-rule.js';
import { dayInSaoPaulo } from './budget.js';
import type { Layer, Context, LayerResult } from './context.js';
import { hasFollowUpSignal, isFollowUp, mentionsTopic } from './conversation.js';
import { env } from '../env.js';
import { countMessages, isLocked, recordMessage } from './employee-control.js';
import { createGenerator, type LlmCall, type AnswerGenerator, type LlmInfo } from './generator.js';
import { messages } from './messages.js';
import { normalizeText } from './normalize.js';
import {
  OMITTED_MESSAGE,
  previousPrivateSubject,
  previousQuestion,
  PRIVATE_QUESTIONS,
  recordTurn,
  type ItemVersions,
  type SessionState,
  type Session,
  type Turn,
} from './sessions.js';
import { openSession, recordExchange } from './conversation-persistence.js';
import { recordLlmUsage } from './records.js';
import { cleanText, toStorablePendingQuestion, toStorableText } from '../security/storable-text.js';
import { hasVerificationData, withoutVerificationData } from '../security/verification-data.js';

const LAYERS: { name: string; run: Layer }[] = [
  { name: 'Recepção e controle', run: layer1Control },
  { name: 'Identificação', run: layer2Identification },
  { name: 'Atendimento humano ativo', run: layer3HumanAgent },
  { name: 'Comandos e mensagens padrão', run: layer4Commands },
  { name: 'Filtro de segurança', run: layer5Safety },
  { name: 'Respostas aprovadas', run: layer6Approved },
  { name: 'Resposta gerada', run: layer7Generated },
  { name: 'Sem certeza', run: layer8Uncertain },
];

export interface TraceStep {
  camada: number;
  nome: string;
  resultado: 'passou' | 'resolveu' | 'pulou';
}

export interface ChatOutput {
  sessaoId: string;
  respostas: string[];
  camada: number;
  trilha: TraceStep[];
  estadoSessao: SessionState;
  confianca?: number;
  itensUsados?: { id: string; tema: string; perguntaPrincipal: string }[];
  /** Pergunta usada na busca quando a mensagem é continuação (reescrita pelo Claude ou concatenada) */
  perguntaReescrita?: string;
  transbordo: boolean;
  alerta: boolean;
  custo: { mensagensBot: number; llmUsd: number };
  llm: LlmInfo;
  /** A camada 7 chamou o gerador nesta mensagem, mesmo que a resposta tenha sido descartada (camada 8) */
  llmUsada: boolean;
  /** Com o atendente ativo, o perfil passou do limite por minuto: a mensagem foi encaminhada e o log registra um aviso */
  limiteExcedido?: true;
}

export class EmployeeNotFoundError extends Error {}

// Claude quando houver ANTHROPIC_API_KEY; senão, o roteirizado
let generator: AnswerGenerator = createGenerator();

/** Troca o gerador da camada 7 (os testes injetam um ClaudeGenerator com cliente mockado); sem argumento, volta ao padrão */
export function setGenerator(next?: AnswerGenerator) {
  generator = next ?? createGenerator();
}

/** Todos os itens da base liberados para o perfil, ordenados pela busca dela */
async function searchItems({ retriever, items }: KnowledgeBase, text: string, employee: Employee): Promise<RankedItem[]> {
  const results = await retriever.search(text, employee, items.length);
  return results.map(({ score, ...rest }) => ({ ...rest, similarity: score }));
}

interface Round {
  result: LayerResult;
  layer: number;
  trace: TraceStep[];
  llm?: LlmInfo;
  llmCostUsd: number;
  llmCalls: LlmCall[];
  rewrittenQuestion?: string;
  /** Itens enviados ao gerador; ausente quando ele não foi chamado */
  sentItems?: KnowledgeItem[];
}

/**
 * Versão de cada item de onde a resposta pode ter saído. Com o gerador, contam também os outros trechos enviados e os
 * itens das respostas anteriores que foram junto: o Claude pode repetir qualquer um deles
 */
async function versionsBehind(
  { layer, result, sentItems }: Round,
  { versions }: KnowledgeBase,
  memory: MemoryView,
): Promise<ItemVersions> {
  // Camada 8: só textos fixos
  if (layer === 8) return {};
  const items = [...(result.usedItems ?? []), ...(sentItems ?? [])];
  return {
    ...(sentItems && (await memory.itemVersions())),
    ...Object.fromEntries(items.flatMap(({ id }) => (versions.has(id) ? [[id, versions.get(id)!]] : []))),
  };
}

async function runLayers(
  knowledge: KnowledgeBase,
  today: string,
  employee: Employee,
  session: Session,
  originalMessage: string,
  messagesInLastMinute: number,
  omitName = false,
): Promise<Round> {
  // Em qualquer estado, a esteira trabalha com a mensagem sem os dados de confirmação
  const { text: message, onlyData: onlyVerificationData } = withoutVerificationData(originalMessage, employee);

  // Perfil bloqueado (em qualquer sessão): a camada 2 responde e nenhuma outra roda
  if (employee.cadastrado && isLocked(employee.id)) {
    session.state = 'bloqueado';
    const trace = LAYERS.map(({ name }, index): TraceStep => ({
      camada: index + 1,
      nome: name,
      resultado: index === 1 ? 'resolveu' : 'pulou',
    }));
    return { result: { replies: [messages.locked] }, layer: 2, trace, llmCostUsd: 0, llmCalls: [] };
  }
  // O bloqueio venceu ou foi liberado: a sessão volta a pedir a confirmação
  if (employee.cadastrado && session.state === 'bloqueado') {
    session.state = 'aguardando-confirmacao';
    session.verificationRequested = false;
  }

  let ranking: Promise<RankedItem[]> | undefined;
  const { topicKeywords } = knowledge;
  const { thresholds } = knowledge.retriever;
  const context: Context = {
    employee,
    session,
    message,
    originalMessage,
    onlyVerificationData,
    text: normalizeText(message),
    omitName,
    messagesInLastMinute,
    generator,
    knowledge,
    ranking: () => (ranking ??= searchWithContext()),
    thresholds,
    memory: memoryFor(session.id).asOf(today, knowledge.versions),
    rankingWithContext: false,
    llmCostUsd: 0,
    llmCalls: [],
  };

  /** Busca com a pergunta anterior junto da atual; undefined quando não acha nada na base */
  async function searchJoined(previous: string): Promise<RankedItem[] | undefined> {
    const question = `${previous} ${message}`;
    const joined = await searchItems(knowledge, question, employee);
    if (!passesGenerated(joined[0], thresholds)) return undefined;
    context.rankingWithContext = true;
    context.rewrittenQuestion = question;
    return joined;
  }

  // Só uma continuação usa a pergunta anterior: assunto novo fica com a busca da própria mensagem
  async function searchWithContext(): Promise<RankedItem[]> {
    // Sem base, não há o que achar: nem a reescrita chama o Claude
    if (knowledge.items.length === 0) return [];
    const direct = await searchItems(knowledge, message, employee);
    const directHasTopic = passesGenerated(direct[0], thresholds);
    const { memory } = context;
    // Logo depois de uma resposta com dados da pessoa não há o que herdar: "e quando vence?" fala das férias, que não estão
    // na memória, e não do assunto anterior a elas
    const previous = previousQuestion(session);
    const afterPrivateQuestion = previousPrivateSubject(session) !== undefined;
    const turns = afterPrivateQuestion ? [] : await memory.turns();

    // Admissão até o dia da compra ou depois dela: a resposta já está escrita, então a reescrita também não chama o Claude
    const admission = findAdmission(
      message,
      turns.map(({ question }) => question),
      isFollowUp(message, directHasTopic, topicKeywords) || hasFollowUpSignal(message, topicKeywords),
      topicKeywords,
    );
    if (admission && admission.period !== 'unclear' && !asksAboutAnotherSubject(context.text, topicKeywords)) {
      context.admission = admission.period;
    }
    if (context.admission && admission?.previousQuestion && !mentionsTopic(context.text, undefined, topicKeywords)) {
      const joined = await searchJoined(admission.previousQuestion);
      if (joined) return joined;
    }

    // Continuação, com chave: o Claude reescreve a pergunta a partir da memória e a busca usa a reescrita
    if (!afterPrivateQuestion && !context.admission && needsRewrite(message, directHasTopic, topicKeywords)) {
      const rewritten = await rewriteQuestion(generator, message, turns, memory.summary);
      if (rewritten) {
        context.llmCostUsd += rewritten.costUsd;
        context.llmCalls.push({ tipo: 'reescrita', custoUsd: rewritten.costUsd });
        recordLlmUsage(session, 'rewrite', generator.model, rewritten.costUsd);
      }
      if (rewritten?.question) {
        const withRewrite = await searchItems(knowledge, rewritten.question, employee);
        // Reescrita que não acha nada na base não substitui a busca: segue o caminho sem reescrita
        if (passesGenerated(withRewrite[0], thresholds)) {
          context.rewrittenQuestion = rewritten.question;
          context.rankingWithContext = true;
          return withRewrite;
        }
      }
    }

    // Sem chave (ou se a reescrita falhar): continuação com similaridade baixa tenta de novo com a pergunta anterior
    if (directHasTopic || afterPrivateQuestion || !isFollowUp(message, directHasTopic, topicKeywords)) return direct;
    return (previous && (await searchJoined(previous))) || direct;
  }

  const trace: TraceStep[] = [];
  let resolved: { result: LayerResult; layer: number } | undefined;

  for (const [index, { name, run }] of LAYERS.entries()) {
    const layer = index + 1;
    if (resolved) {
      trace.push({ camada: layer, nome: name, resultado: 'pulou' });
      continue;
    }
    const result = await run(context);
    trace.push({ camada: layer, nome: name, resultado: result ? 'resolveu' : 'passou' });
    if (result) resolved = { result, layer };
  }

  if (!resolved) throw new Error('Nenhuma camada resolveu a mensagem');
  return {
    ...resolved,
    trace,
    llm: context.llm,
    llmCostUsd: context.llmCostUsd,
    llmCalls: context.llmCalls,
    rewrittenQuestion: context.rewrittenQuestion,
    sentItems: context.sentItems,
  };
}

/** Palavras da dúvida usadas quando ela não tem tema na base */
const WORDS_WITHOUT_TOPIC = 5;

/**
 * Tema do item mais próximo da dúvida (quando relevante) ou, sem ele, as primeiras palavras dela, sem os dados de
 * confirmação. As palavras só podem ser gravadas se a dúvida original também puder.
 */
async function topicOfQuestion(
  knowledge: KnowledgeBase,
  original: string,
  employee: Employee,
): Promise<{ topic: string; storable: boolean }> {
  const question = withoutVerificationData(original, employee).text;
  const [top] = await searchItems(knowledge, question, employee);
  if (passesGenerated(top, knowledge.retriever.thresholds)) return { topic: top.item.tema, storable: true };
  const words = question.replace(/[?!.]+$/, '').trim().split(/\s+/);
  const start = words.slice(0, WORDS_WITHOUT_TOPIC).join(' ');
  return {
    topic: `"${words.length > WORDS_WITHOUT_TOPIC ? `${start}...` : start}"`,
    storable: toStorablePendingQuestion(original, employee) !== undefined,
  };
}

/** Guarda o tema da última resposta resolvida, para a próxima mensagem poder continuar nele */
function rememberAnswer(session: Session, layer: number, result: LayerResult) {
  const usedItems = result.usedItems ?? [];
  if ((layer === 6 || layer === 7) && !result.handoff && usedItems.length > 0) {
    session.lastAnswer = {
      topic: result.topic ?? usedItems[0].tema,
      usedItemIds: usedItems.map(({ id }) => id),
      confidence: result.confidence ?? 0,
    };
  } else if (layer === 8 || result.handoff || result.privateQuestion) {
    session.lastAnswer = undefined;
  }
}

/** Passa a mensagem pela esteira de 8 camadas e devolve a resposta do bot */
export async function processMessage(input: {
  perfilId: string;
  mensagem: string;
  sessaoId?: string;
}): Promise<ChatOutput> {
  // Lidos uma vez só, antes de qualquer espera: uma troca da base ou a virada do dia no meio desta mensagem só vale para
  // a próxima
  const today = dayInSaoPaulo(new Date());
  const knowledge = currentKnowledgeBase(today);
  const employee = findEmployee(input.perfilId);
  if (!employee) throw new EmployeeNotFoundError(`Perfil "${input.perfilId}" não encontrado.`);

  const receivedAt = new Date();
  const session = await openSession(employee, input.sessaoId);
  const memory = memoryFor(session.id);
  // Enquanto o bot espera a confirmação, a mensagem pode ter os dados dela mesmo parando na camada 1
  const awaitingVerification = session.state === 'aguardando-confirmacao' || session.state === 'bloqueado';
  // O limite por minuto vale para o perfil: trocar de sessão não zera a contagem.
  // Só contam as mensagens da esteira do bot: com o atendente ativo, toda mensagem é encaminhada.
  const withHumanAgent = session.state === 'com-atendente';
  const messagesInLastMinute = withHumanAgent ? countMessages(employee.id) : recordMessage(employee.id);
  const rateLimitExceeded = withHumanAgent && messagesInLastMinute > env.LIMITE_POR_MINUTO;

  let round = await runLayers(knowledge, today, employee, session, input.mensagem, messagesInLastMinute);
  const wasVerification = round.layer === 2;
  const { otherPendingQuestions = [] } = round.result;
  let replies = round.result.replies;
  let llm = round.llm;
  let llmCostUsd = round.llmCostUsd;
  const llmCalls = [...round.llmCalls];

  // Dúvida guardada antes da identificação: responde logo depois da confirmação
  const pendingQuestion = round.result.reprocess;
  const [confirmation] = replies;
  if (pendingQuestion) {
    round = await runLayers(knowledge, today, employee, session, pendingQuestion, messagesInLastMinute, true);
    // A confirmação vai no mesmo balão da resposta: cada balão é uma mensagem cobrada no WhatsApp
    // (sem resposta quando a dúvida é encaminhada ao atendente: fica só a confirmação)
    const [first, ...rest] = round.result.replies;
    // A resposta do RM é uma lista: começa em outro parágrafo
    const separator = round.result.storedReply === undefined ? ' ' : '\n\n';
    if (first !== undefined) replies = [`${confirmation}${separator}${first}`, ...rest];
    llm = round.llm ?? llm;
    llmCostUsd += round.llmCostUsd;
    llmCalls.push(...round.llmCalls);
  }

  // Cópia para o banco. Só o texto do Claude poderia repetir um dado de confirmação; os outros são fixos ou aprovados
  // A resposta com dados do RM nunca é copiada: vai o texto que fica no lugar dela
  const { storedReply, privateQuestion } = round.result;
  const repliesToStore =
    storedReply === undefined ? replies : [pendingQuestion ? `${confirmation} ${storedReply}` : storedReply];
  const storableReplies = repliesToStore
    .filter((reply) => round.layer !== 7 || !hasVerificationData(reply, employee))
    .map(cleanText);

  // As outras dúvidas guardadas só são lembradas, no mesmo balão
  if (pendingQuestion && otherPendingQuestions.length > 0) {
    const others = await Promise.all(otherPendingQuestions.map((other) => topicOfQuestion(knowledge, other, employee)));
    const reminder = messages.otherQuestions([...new Set(others.map(({ topic }) => topic))]);
    replies[replies.length - 1] += ` ${reminder}`;
    // Sem tema na base, o lembrete cita as palavras do colaborador
    const storableReminder = others.every(({ storable }) => storable) && toStorablePendingQuestion(reminder, employee);
    if (storableReminder && storableReplies.length > 0) storableReplies[storableReplies.length - 1] += ` ${storableReminder}`;
  }

  // Mensagens da identificação não entram no histórico, que é usado na busca e na pergunta reescrita.
  // As outras entram sem os dados de confirmação, mas é o texto original que decide a gravação
  const isVerification = wasVerification || awaitingVerification;
  const received = withoutVerificationData(input.mensagem, employee);
  const question = isVerification || received.onlyData ? OMITTED_MESSAGE : received.text;
  const storableQuestion = isVerification ? undefined : toStorableText(input.mensagem, employee);
  const privateMark = privateQuestion && PRIVATE_QUESTIONS[privateQuestion];
  recordTurn(session, {
    question: privateMark ?? question,
    replies: storedReply === undefined ? replies : storableReplies,
    stored: {
      question: privateMark ?? storableQuestion ?? OMITTED_MESSAGE,
      replies: storableReplies,
    },
  });

  const { result } = round;
  rememberAnswer(session, round.layer, result);

  // Memória da conversa: só trocas de conteúdo; a dúvida pendente entra no lugar da mensagem de confirmação
  const originalQuestion = pendingQuestion ?? input.mensagem;
  const contentQuestion = withoutVerificationData(originalQuestion, employee).text;
  if (isContentTurn(round.layer, result, contentQuestion)) {
    const validUntil = earliestDay((result.usedItems ?? []).map(({ id }) => knowledge.validUntil.get(id)));
    const turn: Turn = {
      question: contentQuestion,
      replies: result.replies,
      ...(toStorableText(originalQuestion, employee) === undefined && { notStorable: true as const }),
      ...(validUntil && { validUntil }),
      itemVersions: await versionsBehind(round, knowledge, memoryFor(session.id).asOf(today, knowledge.versions)),
    };
    const summaryCost = await memoryFor(session.id).add(turn, generator.summarize?.bind(generator), today, knowledge.versions);
    // A troca que tira as mais antigas da janela faz o Claude resumir, mesmo numa resposta da camada 6
    if (summaryCost > 0) llmCalls.push({ tipo: 'resumo', custoUsd: summaryCost });
    recordLlmUsage(session, 'summary', generator.model, summaryCost);
    llmCostUsd += summaryCost;
  }

  // Só agenda a gravação no banco: a resposta não espera por ela.
  // A dúvida guardada entra no lugar da mensagem de confirmação, que nunca é gravada
  await recordExchange({
    session,
    employee,
    memory,
    receivedAt,
    question: pendingQuestion ? toStorablePendingQuestion(pendingQuestion, employee) : storableQuestion,
    // Só depois da identificação: antes dela, a mensagem fica sem registro nenhum
    questionOmitted: !isVerification && storableQuestion === undefined,
    replies: storableReplies,
    layer: round.layer,
    topic: result.topic ?? result.usedItems?.[0]?.tema,
  });

  return {
    sessaoId: session.id,
    respostas: replies,
    camada: round.layer,
    trilha: round.trace,
    perguntaReescrita: round.rewrittenQuestion,
    estadoSessao: session.state,
    confianca: result.confidence,
    itensUsados: result.usedItems?.map(({ id, tema, perguntaPrincipal }) => ({
      id,
      tema,
      perguntaPrincipal,
    })),
    transbordo: result.handoff ?? false,
    alerta: result.alert ?? false,
    custo: { mensagensBot: replies.length, llmUsd: llmCostUsd },
    // Sem chamada ao gerador nesta mensagem, informa só o modo configurado
    llm: { ...(llm ?? { modo: generator.mode }), chamadas: llmCalls },
    llmUsada: llm !== undefined,
    ...(rateLimitExceeded && { limiteExcedido: rateLimitExceeded }),
  };
}
