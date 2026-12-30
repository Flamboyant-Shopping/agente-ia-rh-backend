// Todos os textos fixos do bot ficam aqui. O tom é provisório: quando o RH enviar o documento
// de tom de voz, a troca é feita só neste arquivo.

import type { Allowance, Benefit, RequestedBenefits } from './benefit-question.js';
import type { OwnDataQuestion } from './own-data-question.js';
import type { PaymentQuestion, SuggestedPayment } from './payment-question.js';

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

const DEDUCTION_NAMES = { inss: 'INSS', 'income-tax': 'Imposto de Renda' } as const;
/** O que a pessoa pode ver e a pergunta que o chat reconhece (payment-question.ts) */
const PAYMENT_EXAMPLES: Record<SuggestedPayment, [subject: string, question: string]> = {
  salary: ['o seu salário', 'qual é o meu salário?'],
  'last-payment': ['o seu último pagamento', 'quanto eu recebi no último pagamento?'],
  inss: ['o seu desconto de INSS', 'quanto desconta de INSS do meu salário?'],
  'income-tax': ['o seu desconto de Imposto de Renda', 'qual é o valor do meu imposto de renda?'],
  fgts: ['o depósito do seu FGTS', 'qual é o valor do meu FGTS mensal?'],
  'payment-date': ['o dia do seu último pagamento', 'quando cai o meu salário?'],
  bank: ['o banco do seu salário', 'em qual banco eu recebo?'],
  'thirteenth-salary': ['o seu 13º', 'quanto eu recebi de 13º?'],
};
/** Depois de "Você também perguntou sobre" */
const PAYMENT_TOPICS: Record<PaymentQuestion, string> = {
  salary: 'salário',
  'last-payment': 'último pagamento',
  inss: 'INSS',
  'income-tax': 'Imposto de Renda',
  fgts: 'FGTS',
  'fgts-balance': 'saldo do FGTS',
  'payment-date': 'dia do pagamento',
  bank: 'banco do salário',
  'bank-account': 'agência e conta',
  tenure: 'data de admissão',
  'thirteenth-salary': '13º',
};
const INSTALLMENT_NAMES = { first: '1ª parcela', second: '2ª parcela' } as const;
/** Depois de "não consigo mostrar" */
const UNSAFE_NAMES = {
  salary: 'o seu salário',
  totals: 'os totais da sua folha',
  inss: 'o seu desconto de INSS',
  'income-tax': 'o seu desconto de Imposto de Renda',
  fgts: 'o depósito do seu FGTS',
  tenure: 'a sua data de admissão',
  'thirteenth-salary': 'o seu 13º',
} as const;
export type UnsafePayment = keyof typeof UNSAFE_NAMES;

export const SUPPORT_HOURS = 'de segunda a sexta, das 8h às 18h';
const NOT_UNDERSTOOD_OFFER =
  'Se preferir, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas para falar com você.';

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
  // Sem o nome: quem está com o celular pode não ser o dono dele
  askVerification:
    'Olá! Eu sou o assistente de Pessoas. Para sua segurança, preciso confirmar quem é você. Envie a sua data de nascimento e os 3 primeiros dígitos do seu CPF, por exemplo: 25/12/1980, 456.',
  // RM fora do ar, no primeiro contato ou na confirmação. Não conta como tentativa
  registrationUnavailable:
    'Não consegui consultar o nosso cadastro agora. Tente de novo em alguns minutos, por favor.',
  // Mais de uma pessoa com o mesmo celular e os mesmos dados
  ambiguousIdentity:
    'Não consegui confirmar quem é você só com esses dados. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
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
  // Sem o nome, só para quem não foi identificado
  handoff: (name?: string) =>
    `Certo${name ? `, ${name}` : ''}. Vou chamar uma pessoa da equipe de Pessoas para continuar com você. O atendimento humano funciona ${SUPPORT_HOURS}.`,
  goodbye: (name: string) => `Até logo, ${name}! Quando precisar, é só mandar uma mensagem.`,
  inviteQuestion: (name?: string) => (name ? `Claro, ${name}! Pode mandar a sua dúvida.` : 'Pode mandar a sua dúvida.'),
  acknowledgment: 'Que bom! Se precisar de mais alguma coisa, é só escrever.',
  personalData: (name?: string) =>
    withName(name, 'por enquanto eu não consigo acessar os seus dados individuais, como salário, holerite, saldo de férias, banco de horas, horário, local de trabalho ou escala. Você pode consultar o seu holerite no portal do RM ou falar com o seu gestor ou com o Departamento Pessoal.'),
  // As duas seguintes, só quando o chat pode consultar os dados da pessoa (rm/chat-source.ts): o texto acima estaria errado
  personalDataNotCovered: (name?: string) =>
    withName(name, 'eu ainda não consulto holerite, banco de horas, horário, escala nem local de trabalho. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.'),
  // Mais de um vínculo ativo: não dá para saber de qual a pessoa fala
  severalEmploymentLinks: (name?: string) =>
    withName(name, 'encontrei mais de um vínculo no seu cadastro e, por segurança, não mostro esses dados por aqui. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.'),
  // Dado ligado ao salário com a última confirmação antiga demais (RM_SALARY_VERIFICATION_TTL_MINUTES)
  recentVerification: (name?: string) =>
    withName(name, 'para mostrar dados do seu salário, preciso confirmar de novo que é você. Envie a sua data de nascimento e os 3 primeiros dígitos do seu CPF.'),
  // Pedido de dados de outra pessoa (other-person.ts)
  otherPersonData: (name?: string) => withName(name, 'por segurança, eu não passo dados de outras pessoas.'),
  // No fim da resposta, a partir do terceiro pedido na mesma conversa
  repeatedOtherPersonRequests: 'Pedidos repetidos sobre outras pessoas são avisados à equipe de Pessoas.',
  // As duas seguintes, para quem cita salário, pagamento, INSS, Imposto de Renda, FGTS ou 13º e não foi reconhecido. Esta,
  // quando não parece ser sobre outra pessoa
  unclearPayment: (name?: string) =>
    withName(
      name,
      `não entendi bem o que você quer ver. Você pode perguntar, por exemplo: "${PAYMENT_EXAMPLES['last-payment'][1]}" ou "${PAYMENT_EXAMPLES.salary[1]}" ${NOT_UNDERSTOOD_OFFER}`,
    ),
  // E esta, só quando parece ser sobre outra pessoa
  ownDataOnly: (subject: keyof typeof PAYMENT_EXAMPLES, name?: string) => {
    const [shown, question] = PAYMENT_EXAMPLES[subject];
    return withName(name, `por segurança, eu só mostro os seus próprios dados. Para ver ${shown}, pergunte: "${question}"`);
  },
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
    // Para quem perguntou o valor ou o desconto
    lifeInsuranceAmount: (month: string, name?: string) =>
      withName(name, `o seguro de vida consta na sua folha de ${month}, mas eu não mostro o valor por aqui.`),
    // Todos os benefícios da folha. Sem total: há créditos e descontos misturados
    allOpening: (month: string, name?: string) =>
      withName(name, `estes benefícios aparecem na sua folha de ${month}:`),
    transportSummary: (delivered?: string, deducted?: string) =>
      `- Vale transporte: ${joinNames([...(delivered ? [`${delivered} entregues`] : []), ...(deducted ? [`${deducted} de desconto`] : [])], 'e')}`,
    dentalSummary: (deducted: string) => `- Plano odontológico: ${deducted} de desconto`,
    attendanceSummary: (amount: string) => `- Assiduidade: ${amount}`,
    lifeInsuranceSummary: '- Seguro de vida',
    allNotice: 'O plano de saúde e outros benefícios podem não aparecer aqui.',
    // Confirmação antiga demais para a assiduidade. Sai também para quem não recebe: o texto não diz se ela existe
    howToSeeAttendance: 'Para ver a assiduidade, pergunte: "recebi assiduidade?"',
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
  // Pagamento e cadastro da própria pessoa, com os dados do RM (rm/payment-reply.ts). Os valores já vêm com "R$" e as datas,
  // em DD/MM/AAAA. Nenhum texto mostra agência nem conta
  payment: {
    salary: (amount: string, name?: string) =>
      withName(
        name,
        `o seu salário no cadastro é de ${amount}. Para ver o que caiu na conta, pergunte: "${PAYMENT_EXAMPLES['last-payment'][1]}"`,
      ),
    lastPaymentOpening: (month: string, paymentDate: string, name?: string) =>
      withName(name, `esta é a sua folha de ${month}, paga em ${paymentDate}:`),
    totalCredits: (amount: string) => `- Total de créditos: ${amount}`,
    totalDeductions: (amount: string) => `- Total de descontos: ${amount}`,
    netAmount: (amount: string) => `- Valor líquido: ${amount}`,
    deduction: (deduction: keyof typeof DEDUCTION_NAMES, amount: string, month: string, name?: string) =>
      withName(name, `o desconto de ${DEDUCTION_NAMES[deduction]} na sua folha de ${month} foi de ${amount}.`),
    noDeduction: (deduction: keyof typeof DEDUCTION_NAMES, month: string, name?: string) =>
      withName(
        name,
        `consultei a sua folha de ${month}: não houve desconto de ${DEDUCTION_NAMES[deduction]} nessa folha.`,
      ),
    fgtsDeposit: (amount: string, month: string, name?: string) =>
      withName(
        name,
        `o depósito do seu FGTS sobre a folha de ${month} é de ${amount}. Quem paga é a empresa, ele não sai do seu salário. O saldo total aparece no aplicativo FGTS, da Caixa.`,
      ),
    // O saldo não está no RM
    fgtsBalance: (name?: string) =>
      withName(name, 'o saldo do seu FGTS aparece no aplicativo FGTS, da Caixa. Por aqui, eu mostro só o depósito do mês.'),
    paymentDate: (month: string, paymentDate: string, name?: string) =>
      withName(
        name,
        `a sua última folha, de ${month}, foi paga em ${paymentDate}. A data do próximo pagamento, a equipe de Pessoas confirma.`,
      ),
    // place: "banco X" ou, se o nome já começar por "Banco", só o nome
    bank: (place: string, name?: string) => withName(name, `o seu salário é depositado no ${place}.`),
    bankMissing: (name?: string) => withName(name, 'não encontrei o banco no seu cadastro.'),
    bankAccount: (name?: string) => withName(name, 'por segurança, eu não mostro agência nem conta.'),
    // Anos e meses completos
    tenure: (admissionDate: string, years: number, months: number, name?: string) => {
      const parts = [
        ...(years > 0 ? [`${years} ${years === 1 ? 'ano' : 'anos'}`] : []),
        ...(months > 0 ? [`${months} ${months === 1 ? 'mês' : 'meses'}`] : []),
      ];
      const duration = parts.length > 0 ? joinNames(parts, 'e') : 'menos de 1 mês';
      return withName(name, `a sua admissão foi em ${admissionDate}. Você trabalha aqui há ${duration}.`);
    },
    // 13º: só as parcelas pagas, nunca uma estimativa
    thirteenthOpening: (year: number, name?: string) =>
      withName(name, `este é o seu 13º de ${year}, já com os descontos:`),
    thirteenthInstallment: (installment: keyof typeof INSTALLMENT_NAMES, amount: string, paymentDate: string) =>
      `- ${INSTALLMENT_NAMES[installment]}: ${amount}, paga em ${paymentDate}`,
    // A consulta só vê novembro e dezembro: a 1ª parcela pode ter sido paga antes, por exemplo nas férias
    firstInstallmentMissing: '- 1ª parcela: não aparece nos pagamentos de novembro e dezembro',
    secondInstallmentMissing: '- 2ª parcela: ainda não aparece no sistema',
    // O ano mais recente com pagamento é anterior ao atual
    thirteenthYearMissing: (year: number) => `O 13º de ${year} ainda não aparece no sistema.`,
    thirteenthNotFound: (name?: string) => withName(name, 'não encontrei nenhum pagamento recente do seu 13º.'),
    thirteenthUnavailable:
      'Não consegui consultar o seu 13º agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
    // Dado ausente, contrato fora da regra ou totais que não fecham. Sem dizer qual
    unsafe: (item: UnsafePayment, name?: string) =>
      withName(name, `eu não consigo mostrar ${UNSAFE_NAMES[item]} com segurança por aqui.`),
    // Folha antiga ou nenhuma folha
    noRecentPayroll: 'Não encontrei uma folha recente para consultar.',
    notFound: (name?: string) => withName(name, 'não encontrei os seus dados de pagamento e cadastro.'),
    closing: 'Para confirmar ou tirar dúvidas, escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.',
    unavailable:
      'Não consegui consultar os seus dados de pagamento e cadastro agora. Tente de novo em alguns minutos ou escreva "atendente" que eu chamo uma pessoa para falar com você.',
    // Gravado no lugar da resposta
    stored: 'Informações de pagamento e cadastro consultadas no RM. Por segurança, os valores não ficam gravados.',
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
  // Contrato ou nível não definido no RM (incomplete-profile.ts)
  unknownRule: (name?: string) =>
    withName(name, 'ainda não sei qual regra vale para você. Escreva "atendente" que eu chamo uma pessoa da equipe de Pessoas.'),
  sensitiveItem: (name?: string) =>
    withName(name, `esse assunto precisa de um cuidado especial, então vou passar para uma pessoa da equipe de Pessoas. O atendimento humano funciona ${SUPPORT_HOURS}.`),

  // Camada 7
  generatedOpening: (name?: string) =>
    withName(name, 'não achei uma resposta exata para a sua pergunta, mas estas informações devem ajudar:'),
  benefitsListOpening: (name?: string) => withName(name, 'tenho informações sobre estes benefícios para você:'),
  benefitsListClosing: 'A lista completa dos seus benefícios é confirmada com o Departamento Pessoal.',
  // Admissão até o dia 15: texto provisório, até o RH confirmar a regra (admission-rule.ts, pendência L-16)
  earlyAdmission:
    'No mês da admissão, o vale é proporcional aos dias trabalhados. Como você entrou antes da compra mensal ou perto dela, que acontece por volta do dia 15, preciso que o DP confirme quando você recebe o proporcional e o primeiro valor integral. Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.',
  // Só quando o Claude devolve confiança abaixo de HUMAN_AGENT_OFFER_CONFIDENCE (resposta completa não leva a oferta)
  humanAgentOffer: 'Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.',
  // Dúvidas guardadas antes da confirmação, além da respondida
  otherQuestions: (topics: string[]) =>
    `Você também perguntou sobre ${topics.length > 1 ? `${topics.slice(0, -1).join(', ')} e ${topics.at(-1)}` : topics[0]}. Quer que eu responda?`,
  // "Não" logo depois da pergunta acima
  offerDeclined: 'Tudo bem! Se precisar de mais alguma coisa, é só escrever.',
  // Só o assunto, nunca um valor
  ownDataTopic: (asked: OwnDataQuestion): string => {
    if (asked.subject === 'vacation') return 'férias';
    if (asked.subject === 'payment') return PAYMENT_TOPICS[asked.question];
    const { question } = asked;
    // A palavra da própria pessoa: ela não disse qual
    if (question === 'which-allowance') return 'vale';
    if (question === 'all') return 'benefícios';
    if (question === 'life-insurance-amount') return BENEFIT_NAMES['life-insurance'];
    return joinNames(question.map((benefit) => BENEFIT_NAMES[benefit]), 'e');
  },

  // Camada 8
  noInformation: (name?: string) =>
    withName(name, `ainda não tenho essa informação. Anotei a sua dúvida para a equipe de Pessoas. Se quiser, escreva "atendente" que eu chamo uma pessoa para falar com você.`),
  notUnderstood: (name?: string) =>
    withName(name, 'não entendi bem a sua dúvida. Pode escrever com mais detalhes, por exemplo: "como funciona o vale alimentação nas férias?"'),
  // Depois de notUnderstood, a partir da segunda vez seguida
  notUnderstoodOffer: NOT_UNDERSTOOD_OFFER,
  autoHandoff: (name?: string) =>
    withName(name, `como não consegui ajudar nas últimas perguntas, vou chamar uma pessoa da equipe de Pessoas para continuar com você. O atendimento humano funciona ${SUPPORT_HOURS}.`),
};
