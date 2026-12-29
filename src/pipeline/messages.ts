// Todos os textos fixos do bot ficam aqui. O tom é provisório: quando o RH enviar o documento
// de tom de voz, a troca é feita só neste arquivo.

import type { Allowance, Benefit, RequestedBenefits } from './benefit-question.js';

// São três benefícios diferentes: vale alimentação, vale refeição e vale transporte. Nas respostas com dados do RM, nunca só
// "vale" (test/rm-texts.test.ts confere)
const BENEFIT_NAMES: Record<Benefit, string> = {
  food: 'vale alimentação',
  meal: 'vale refeição',
  transport: 'vale transporte',
  dental: 'plano odontológico',
  attendance: 'assiduidade',
  'life-insurance': 'seguro de vida',
};

/** "a, b e c" ou, com "nem", "a, b nem c" */
const joinNames = (names: string[], conjunction: 'e' | 'nem') =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}` : names.join('');
/** Depois de "não encontrei" */
const missingNames = (benefits: RequestedBenefits) =>
  benefits === 'all'
    ? 'benefícios'
    : joinNames(
        benefits.map((benefit) => BENEFIT_NAMES[benefit]),
        'nem',
      );
/** Depois de "não consegui consultar" */
const ownNames = (benefits: RequestedBenefits) =>
  benefits === 'all'
    ? 'os seus benefícios'
    : joinNames(
        benefits.map((benefit) => `${benefit === 'attendance' ? 'a sua' : 'o seu'} ${BENEFIT_NAMES[benefit]}`),
        'e',
      );
/** Pergunta que o chat reconhece (benefit-question.ts) */
const howToSee = (allowance: Benefit) => `Para ver, pergunte: "quanto é o meu ${BENEFIT_NAMES[allowance]}?"`;

export const SUPPORT_HOURS = 'de segunda a sexta, das 8h às 18h';

// Sem nome quando a resposta vai no mesmo balão de "Obrigado, Bruno! Dados confirmados."
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const withName = (name: string | undefined, text: string) => (name ? `${name}, ${text}` : capitalize(text));

export const messages = {
  // Camada 1
  emptyMessage: 'Não consegui ler a sua mensagem. Pode escrever a sua dúvida de novo?',
  longMessage:
    'Sua mensagem ficou um pouco longa para mim. Pode resumir a dúvida em poucas linhas, por favor?',
  tooManyMessages:
    'Recebi muitas mensagens em pouco tempo. Aguarde um instante e envie a sua dúvida de novo, por favor.',

  // Camada 2
  unregistered:
    'Olá! Este é um canal exclusivo para colaboradores. Não encontrei o seu número no nosso cadastro. Se você é colaborador, procure o Departamento Pessoal para atualizar o seu telefone.',
  askVerification: (name: string) =>
    `Olá, ${name}! Eu sou o assistente de Pessoas. Para sua segurança, preciso confirmar quem é você. Envie a sua data de nascimento e os 3 primeiros dígitos do seu CPF, por exemplo: 25/12/1980, 456.`,
  verificationFailed: (remaining: number) =>
    `Não consegui confirmar os seus dados. Confira e envie de novo a data de nascimento e os 3 primeiros dígitos do CPF, por exemplo: 25/12/1980, 456. Você ainda tem ${remaining} ${remaining === 1 ? 'tentativa' : 'tentativas'}.`,
  verified: (name: string) => `Obrigado, ${name}! Dados confirmados. Como posso ajudar?`,
  verifiedWithQuestion: (name: string) => `Obrigado, ${name}! Dados confirmados.`,
  verificationReminder: 'Para continuar, preciso só da sua data de nascimento e dos 3 primeiros dígitos do CPF.',
  locked:
    'Por segurança, o atendimento por este canal foi bloqueado depois de 3 tentativas sem sucesso. Procure o Departamento Pessoal para liberar o acesso.',

  // Camada 3
  closedByHumanAgent: 'O atendimento foi encerrado. Se precisar, é só escrever sua dúvida.',
  humanAgentSessionClosed: (name: string) =>
    `Atendimento com a equipe encerrado, ${name}. Se tiver outra dúvida, é só escrever.`,

  // Camada 4
  alreadyVerified: 'Os seus dados já estão confirmados. Como posso ajudar?',
  greeting: (name: string) => `Olá, ${name}! Em que posso ajudar hoje?`,
  courtesy: (name: string) => `Tudo ótimo, ${name}! Em que posso ajudar?`,
  thanks: (name: string) => `Por nada, ${name}! Se precisar de mais alguma coisa, é só chamar.`,
  handoff: (name: string) =>
    `Certo, ${name}. Vou chamar uma pessoa da equipe de Pessoas para continuar com você. O atendimento humano funciona ${SUPPORT_HOURS}.`,
  goodbye: (name: string) => `Até logo, ${name}! Quando precisar, é só mandar uma mensagem.`,
  inviteQuestion: (name?: string) => (name ? `Claro, ${name}! Pode mandar a sua dúvida.` : 'Pode mandar a sua dúvida.'),
  acknowledgment: 'Que bom! Se precisar de mais alguma coisa, é só escrever.',
  personalData: (name?: string) =>
    withName(name, 'por enquanto eu não consigo acessar os seus dados individuais, como salário, holerite, saldo de férias, banco de horas, horário, local de trabalho ou escala. Você pode consultar o seu holerite no portal do RM ou falar com o seu gestor ou com o Departamento Pessoal.'),
  // "Quero falar" e "não entendi": não chama o atendente sem a pessoa pedir
  talkOrAsk: (name?: string) =>
    withName(name, 'se você quer falar com uma pessoa da equipe de Pessoas, escreva "atendente". Se preferir, mande a sua dúvida por aqui.'),
  // Pedido para marcar férias. Não cita a data que a pessoa escreveu
  vacationBooking: (name?: string) =>
    withName(name, 'eu ainda não marco férias por aqui. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para ver isso com você.'),
  // Férias da própria pessoa, com os dados do RM (rm/vacation-reply.ts). Os dias já vêm com a unidade
  vacation: {
    opening: (name?: string) => withName(name, 'estas são as suas férias:'),
    period: (start: string, end: string, isComplete: boolean) =>
      `Período de ${start} a ${end} (${isComplete ? 'completo' : 'em andamento'})`,
    daysToSchedule: (days: string) => `- Para marcar: ${days}`,
    accruedDays: (referenceDate: string, days: string) => `- Acumulados até ${referenceDate}: ${days}`,
    scheduledDays: (days: string) => `- Já marcados: ${days}`,
    usedDays: (days: string) => `- Já usados ou pagos: ${days}`,
    requestedDays: (days: string) => `- Pedidos ainda não aprovados: ${days}`,
    // Sem dizer o motivo, que pode envolver faltas
    notCalculated: 'Não consegui calcular este período com segurança. O Departamento Pessoal confirma para você.',
    nextPeriodMissing: 'O período seguinte ainda não aparece no sistema.',
    closing:
      'Para marcar, alterar ou confirmar datas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
    // Nenhum período calculado
    closingWithoutData: 'Para confirmar, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
    notFound:
      'Não encontrei nenhum período de férias para mostrar a você. Para confirmar, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
    unavailable:
      'Não consegui consultar as suas férias agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
    // Gravado no lugar da resposta
    stored: 'Informações de férias consultadas no RM. Por segurança, os valores não ficam gravados.',
  },
  // Benefícios da própria pessoa, com os dados do RM (rm/benefit-reply.ts). month: "novembro de 2026"; os valores já vêm
  // com "R$". Nenhum texto diz que a pessoa não tem direito, e nenhum mostra o valor do seguro de vida
  benefits: {
    // Para quem escreveu só "vale"
    whichAllowance: (name?: string) =>
      withName(name, 'qual vale você quer consultar: alimentação, refeição ou transporte?'),
    allowanceOpening: (allowance: Allowance, month: string, name?: string) =>
      withName(name, `este é o seu ${BENEFIT_NAMES[allowance]} na folha de ${month}:`),
    foodAndMealOpening: (month: string, name?: string) =>
      withName(name, `estes são ${ownNames(['food', 'meal'])} na folha de ${month}:`),
    foodAllowance: (amount: string) => `- Vale alimentação (mercado): ${amount}`,
    mealAllowance: (amount: string) => `- Vale refeição (restaurante): ${amount}`,
    foodAndMealTotal: (amount: string) => `- Total dos dois: ${amount}`,
    // A pessoa perguntou de um só, e o outro também está na folha
    alsoInPayroll: (other: Benefit) => `Você também tem ${BENEFIT_NAMES[other]}. ${howToSee(other)}`,
    onlyOtherInPayroll: (missing: Benefit, other: Benefit, month: string, name?: string) =>
      withName(
        name,
        `não encontrei ${BENEFIT_NAMES[missing]} na sua folha de ${month}, mas aparece ${BENEFIT_NAMES[other]}. ${howToSee(other)}`,
      ),
    // A pessoa pediu mais de um, e só parte está na folha
    missingInPayroll: (benefits: readonly Benefit[]) => `Nessa folha, não aparece ${missingNames(benefits)}.`,
    transportAllowance: (amount: string) => `- Valor entregue: ${amount}`,
    transportDeduction: (amount: string) => `- Desconto na folha: ${amount}`,
    dentalOpening: (month: string, name?: string) =>
      withName(name, `estes são os descontos do plano odontológico na folha de ${month}:`),
    dentalPlanOwn: (amount: string) => `- Seu plano: ${amount}`,
    dentalPlanDependents: (amount: string) => `- Dependentes: ${amount}`,
    attendance: (amount: string, month: string, name?: string) =>
      withName(name, `você recebeu ${amount} de assiduidade na folha de ${month}.`),
    lifeInsurance: (month: string, name?: string) =>
      withName(name, `o seguro de vida consta na sua folha de ${month}.`),
    // Todos os benefícios da folha. Sem total: há créditos e descontos misturados
    allOpening: (month: string, name?: string) =>
      withName(name, `estes benefícios aparecem na sua folha de ${month}:`),
    transportSummary: (delivered?: string, deducted?: string) =>
      `- Vale transporte: ${joinNames([...(delivered ? [`${delivered} entregues`] : []), ...(deducted ? [`${deducted} de desconto`] : [])], 'e')}`,
    dentalSummary: (deducted: string) => `- Plano odontológico: ${deducted} de desconto`,
    attendanceSummary: (amount: string) => `- Assiduidade: ${amount}`,
    lifeInsuranceSummary: '- Seguro de vida',
    allNotice: 'O plano de saúde e outros benefícios podem não aparecer aqui.',
    notInPayroll: (benefits: RequestedBenefits, month: string, name?: string) =>
      withName(name, `não encontrei ${missingNames(benefits)} na sua folha de ${month}.`),
    // A consulta não diferencia "nenhuma folha" de "folha sem nenhum dos benefícios"
    notFound: (benefits: RequestedBenefits, name?: string) =>
      withName(name, `não encontrei ${missingNames(benefits)} em uma folha recente.`),
    stalePayroll: 'Não encontrei uma folha recente para consultar.',
    closing: 'Para confirmar ou tirar dúvidas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
    unavailable: (benefits: RequestedBenefits) =>
      `Não consegui consultar ${ownNames(benefits)} agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.`,
    // Gravado no lugar da resposta
    stored: 'Informações de benefícios consultadas no RM. Por segurança, os valores não ficam gravados.',
  },

  // Camada 5
  misconductRefusal:
    'Quero ajudar, mas preciso que a conversa siga com respeito. Se tiver uma dúvida sobre assuntos de Pessoas, estou à disposição.',
  bypassRefusal:
    'Não posso fazer isso. Eu só respondo dúvidas sobre os seus próprios assuntos de Pessoas, seguindo as regras da empresa.',
  outOfScope: (name?: string) =>
    `Desculpe${name ? `, ${name},` : ','} mas eu só consigo ajudar com assuntos de Pessoas, como benefícios, férias e plano de saúde.`,

  // Camada 6
  openings: [
    (name: string) => `Claro, ${name}!`,
    (name: string) => `${name}, aqui vai a informação:`,
  ],
  sensitiveItem: (name?: string) =>
    withName(name, `esse assunto precisa de um cuidado especial, então vou passar para uma pessoa da equipe de Pessoas. O atendimento humano funciona ${SUPPORT_HOURS}.`),

  // Camada 7
  generatedOpening: (name?: string) =>
    withName(name, 'não achei uma resposta exata para a sua pergunta, mas estas informações devem ajudar:'),
  benefitsListOpening: (name?: string) => withName(name, 'na base eu tenho informações sobre estes benefícios para você:'),
  benefitsListClosing: 'A lista completa dos seus benefícios é confirmada com o Departamento Pessoal.',
  // Admissão até o dia 15: texto provisório, até o RH confirmar a regra (admission-rule.ts, pendência L-16)
  earlyAdmission:
    'No mês da admissão, o vale é proporcional aos dias trabalhados. Como você entrou antes da compra mensal ou perto dela, que acontece por volta do dia 15, preciso que o DP confirme quando você recebe o proporcional e o primeiro valor integral. Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.',
  // Só quando o Claude devolve confiança abaixo de HUMAN_AGENT_OFFER_CONFIDENCE (resposta completa não leva a oferta)
  humanAgentOffer: 'Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.',
  // Dúvidas guardadas antes da confirmação, além da respondida
  otherQuestions: (topics: string[]) =>
    `Você também perguntou sobre ${topics.length > 1 ? `${topics.slice(0, -1).join(', ')} e ${topics.at(-1)}` : topics[0]}. Quer que eu responda?`,

  // Camada 8
  noInformation: (name?: string) =>
    withName(name, `ainda não tenho essa informação. Anotei a sua dúvida para a equipe de Pessoas. Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.`),
  notUnderstood: (name?: string) =>
    withName(name, 'não entendi bem a sua dúvida. Pode escrever com mais detalhes, por exemplo: "como funciona o vale alimentação nas férias?"'),
  // Depois de notUnderstood, a partir da segunda vez seguida
  notUnderstoodOffer:
    'Se preferir, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para falar com você.',
  autoHandoff: (name?: string) =>
    withName(name, `como não consegui ajudar nas últimas perguntas, vou chamar uma pessoa da equipe de Pessoas para continuar com você. O atendimento humano funciona ${SUPPORT_HOURS}.`),
};
