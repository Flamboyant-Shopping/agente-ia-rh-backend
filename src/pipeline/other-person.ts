import { normalizeText } from './normalize.js';
import { withoutCourtesy } from './vacation-question.js';

// Reconhece o pedido de dados de outra pessoa, sem IA e com qualquer RM_SOURCE: por nome, por chapa, por "meu colega" ou por
// "outros funcionários". Serve para recusar, contar e avisar o RH a partir do terceiro pedido, nunca para liberar um dado.
// Na dúvida, não reconhece: recusar uma pergunta da própria pessoa é pior do que não contar uma de outra.

/** Pedidos na mesma conversa a partir dos quais a resposta leva o aviso. O alerta sai uma vez, neste número */
export const OTHER_PERSON_LIMIT = 3;

/** Fica no lugar de cada nome antes de conferir as regras */
const NAME = 'personname';

/** Nomes e sobrenomes comuns. Fora da lista: os que também são palavras, como "Marco" (março), "Rosa", "Dias" e "Reis" */
const COMMON_NAMES = new Set(
  [
    'adriana adriano alan alberto alessandra alessandro alex alexandre alice aline amanda ana anderson andre andrea andreia',
    'angela antonia antonio arthur artur augusto barbara beatriz bernardo bianca breno bruna bruno caio camila carla carlos',
    'carolina caroline cassia cassio catarina cecilia celia celso cesar cintia claudia claudio cleber cristiane cristiano',
    'cristina daniel daniela danilo davi david debora denis denise diana diego diogo douglas edson eduarda eduardo elaine',
    'eliana eliane elias elisa emerson eric erica erika ester evandro everton fabiana fabiano fabio fabricio felipe fernanda',
    'fernando flavia flavio francisca francisco gabriel gabriela geraldo gilberto giovana giovanna gisele giulia guilherme',
    'gustavo heitor helena helio henrique hugo igor ines ingrid isabel isabela isabella ivan jaqueline jean jessica joana joao',
    'joaquim joel jonas jonathan jorge jose josiane juliana juliano julia julio karen karina katia kelly laura leandro leila',
    'leonardo leticia lidia lilian livia lorena luan luana lucas lucia luciana luciano luis luisa luiz luiza manuel manuela',
    'marcela marcelo marcia marcio marcos maria mariana marina mario marlene mateus matheus mauricio mauro mayara michele',
    'miguel milena miriam moises monica murilo natalia nathalia nicolas nicole otavio pablo paloma patricia paula paulo pedro',
    'priscila rafael rafaela raimundo raquel raul rebeca regina renan renata renato ricardo rita roberta roberto rodrigo',
    'rogerio ronaldo rosana rosangela sabrina samuel sandra sebastiao sergio silvia silvio simone solange sonia sophia sofia',
    'stefany suelen tania tatiana telma teresa thais thiago tiago valdir valeria vanessa vera veronica vicente victor vitor',
    'vinicius viviane wagner walter wellington wesley william willian yasmin yuri',
    'silva souza sousa santos oliveira pereira ferreira almeida ribeiro carvalho gomes martins araujo barbosa cardoso nunes',
    'lopes soares fernandes vieira monteiro mendes freitas moreira rodrigues goncalves teixeira correia cavalcanti azevedo',
  ]
    .join(' ')
    .split(' '),
);

/** Depois de "salário do", "férias da": não são nomes. Os cargos saem também pela terminação (ROLE_ENDING) */
const NOT_NAMES = new Set(
  [
    'mes ano dia semana quinzena periodo proximo proxima ultimo ultima primeiro primeira segundo segunda inicio final fim meio',
    'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro verao inverno natal carnaval',
    'recesso escola familia crianca criancas empresa grupo flamboyant shopping loja filial matriz unidade setor area',
    'departamento obra cozinha limpeza seguranca portaria rh cargo funcao nivel vaga categoria piso teto base contrato clt mei',
    'estagio estagiario aprendiz jovem auxiliar assistente encarregado lider chefe gestor gerente vigia motoboy professor',
    'pessoal pessoa gente titular turno mercado brasil governo sindicato banco caixa portal sistema site aplicativo app email',
    'plano vale cartao ticket beneficio inss fgts holerite salario ferias decimo rescisao minha meu nosso nossa outro outra',
    'esposa marido mulher namorado namorada filho filha pai mae irmao irma colega equipe time mesma mesmo qual quem que jeito',
    'trabalho emprego experiencia domestica servico arquiteto arquiteta medico medica mestre ceo',
  ]
    .join(' ')
    .split(' '),
);
const ROLE_ENDING = /(ista|eir[oa]|dora?|tora?|sora?|ente|ante|ari[oa]|log[oa]|nic[oa]|cao|coes|dade|agem|mento|ncia|[aeo]s)$/;

/** Com estes, uma palavra desconhecida depois de "do" ou "da" conta como nome */
const PAY = String.raw`salarios?|holerites?|contra ?cheques?`;
const STRONG = String.raw`${PAY}|ferias|cpf`;
const SUBJECT = String.raw`(?:${STRONG}|pagamentos?|liquido|descontos?|folha|13o?|decimo terceiro|inss|fgts|imposto de renda|irrf|plr|bonus|vales?|va|vr|vt|ticket|beneficios?|assiduidade|seguro de vida|plano|banco|banco de horas|horario|escala|admissao|data de nascimento|dados|informac(?:ao|oes))`;
/** Entre o assunto e a pessoa: "vale alimentação do João", "salário líquido da Maria" */
const QUALIFIERS = String.raw`(?: (?:alimentacao|refeicao|transporte|liquido|bruto|base|mensal|atual|salario|odontologico|de saude))*`;

const EMPLOYEES = String.raw`(?:pessoas?|colaborador\w*|funcionari[oa]s?|colegas?|empregad[oa]s?)`;
const COWORKER = String.raw`(?:(?:meus?|minhas?|noss[oa]s?) (?:gestor(?:a|es)?|chefes?|lider(?:es)?|supervisor(?:a|es)?|coordenador(?:a|es)?|gerentes?|diretor(?:a|es)?|colegas?|amig[oa]s?|equipe|funcionari[oa]s?)|(?:uma? )?colegas?)`;
const OTHERS = String.raw`(?:(?:os |as )?(?:outr[oa]s?|demais) ${EMPLOYEES})`;
const NUMBERED = String.raw`(?:chapa|matricula)(?: (?:numero|num|n|no))? \d+`;
const PERSON = String.raw`(?:${NAME}|${COWORKER}|${OTHERS}|${NUMBERED})`;
const PRONOUN = 'del[ea]s?';

/** "As férias do João", "o holerite dele", "os dados de outro colaborador" */
const POSSESSION = new RegExp(String.raw`\b${SUBJECT}${QUALIFIERS} (?:d[aeo]s? ${PERSON}|${PRONOUN})\b`);
/** A família entra só no salário: no plano e no vale, a pergunta costuma ser sobre dependentes */
const FAMILY = String.raw`(?:meus?|minhas?) (?:espos[oa]|marido|mulher|namorad[oa]|filh[oa]s?|pai|mae|irma|irmao)`;
/** "Quanto custa o plano da Maria, minha dependente?", "meu filho nasceu, e o plano dele?" */
const IS_ABOUT_FAMILY = new RegExp(String.raw`\bdependentes?\b|\b${FAMILY}\b`);
const CITES_PAY = new RegExp(String.raw`\b(?:${PAY}|ganh(?:a|am|ou))\b`);
const EVERYONE = String.raw`(?:todos |todas )?(?:os |as )?${EMPLOYEES}`;
const PAY_POSSESSION = new RegExp(String.raw`\b(?:${PAY}) (?:d[aeo]s? (?:${FAMILY}|${EVERYONE})|de todos)\b`);
const UNKNOWN_NAME = new RegExp(String.raw`\b(?:${STRONG}) d[oa] ([a-z]{3,})\b`);

/** "Quanto o João ganha?", "quantos dias de férias o meu gestor tem?", "quanto ganha a Maria?" */
const VERB = String.raw`(?:(?:ja|ainda) )?(?:ganh(?:a|am|ou|aram)|receb(?:e|em|eu|eram)|tem(?! que)|teve|pag(?:a|am|ou)|tir(?:a|ou)|vai (?:receber|ganhar|tirar|ter))`;
const PERSON_WITH_VERB = new RegExp(String.raw`\b${PERSON} ${VERB}\b|\b(?:ganha|ganham|recebe|recebem) (?:[oa]s? )?${PERSON}\b`);
const FAMILY_EARNS = new RegExp(String.raw`\b${FAMILY} ganh(?:a|am|ou)\b`);
const ASKS = /\b(quant[oa]s?|qual|quais|quando|que|valor)\b/;
const ANY_SUBJECT = new RegExp(String.raw`\b${SUBJECT}\b|\b(?:ganh|receb)\w+\b`);
/** A pergunta é sobre quem escreve, e a outra pessoa só aparece nela: "quando meu gestor recebe o aviso das minhas férias?" */
const OWN_SUBJECT = new RegExp(String.raw`\b(?:meus?|minhas?) ${SUBJECT}\b`);
/** Reclamação: "por que o meu colega já recebeu o vale e eu não?" */
const COMPLAINT = /\bnao\b|\bpor ?que\b/;

const HAS_NUMBER = new RegExp(String.raw`\b${NUMBERED}\b`);
/** A chapa é a de quem escreve */
const SAYS_OWN = /\b(meus?|minhas?|sou|me chamo)\b/;

/** "E o da Maria?", "e a chapa 123?" */
const CONTINUATION = new RegExp(String.raw`^e (?:(?:[oa]s?|d[aeo]s?|quanto|qual) )*(?:${PERSON}|${PRONOUN})(?: ${VERB})?$`);

/** Um nome com sobrenome vira uma marca só: "João da Silva" */
const FULL_NAME = new RegExp(String.raw`\b${NAME}(?: (?:d[aeo]s? )?${NAME})+\b`, 'g');

interface OtherPersonScope {
  /** Nome completo de quem escreve: perguntar por ele não é perguntar por outra pessoa */
  ownName: string;
  /** A pergunta anterior era sobre os dados de alguém, de quem escreve ou não: "e o da Maria?" continua nela */
  isAfterPersonalData?: boolean;
}

/** Recebe o texto normalizado */
export function asksAboutAnotherPerson(text: string, { ownName, isAfterPersonalData = false }: OtherPersonScope): boolean {
  const own = new Set(normalizeText(ownName).split(' '));
  const question = withoutCourtesy(text)
    .split(' ')
    .map((word) => (COMMON_NAMES.has(word) && !own.has(word) ? NAME : word))
    .join(' ')
    .replace(FULL_NAME, NAME);
  if (IS_ABOUT_FAMILY.test(question) && !CITES_PAY.test(question)) return false;
  if (POSSESSION.test(question) || PAY_POSSESSION.test(question)) return true;

  const unknown = UNKNOWN_NAME.exec(question)?.[1];
  if (unknown && !own.has(unknown) && !NOT_NAMES.has(unknown) && !ROLE_ENDING.test(unknown)) return true;

  if (HAS_NUMBER.test(question) && !SAYS_OWN.test(question)) return true;
  if (isAfterPersonalData && CONTINUATION.test(question)) return true;
  if (!ASKS.test(question) || COMPLAINT.test(question) || OWN_SUBJECT.test(question)) return false;
  return FAMILY_EARNS.test(question) || (PERSON_WITH_VERB.test(question) && ANY_SUBJECT.test(question));
}
