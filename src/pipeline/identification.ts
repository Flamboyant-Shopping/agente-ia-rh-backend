import { employees, findEmployee } from '../data/loader.js';
import type { Employee, RegisteredEmployee, UnregisteredEmployee } from '../domain/types.js';
import { canQueryOwnData, findEmploymentLinks, findRegistration } from '../rm/chat-source.js';
import { toFirstName } from '../rm/employee-profile.js';
import { parsePhone } from '../rm/phone.js';
import type { EmploymentLink } from '../rm/rm-source.js';
import { isoDay } from '../rm/sql-day.js';
import { hasIdentitySecret, opaqueId } from '../security/identity.js';
import type { Identity } from './identities.js';

// Quem é a pessoa do outro lado. Com a fonte simulada, o celular e os dados da confirmação são conferidos no RM, e o perfil
// da lista fictícia só diz de qual celular a mensagem veio. Com none e sqlserver, vale a lista (data/employees.json).

export const usesRmIdentity = canQueryOwnData;

/** Identificador gravado no lugar do celular. O mesmo número dá sempre o mesmo, com ou sem 55 e com ou sem o 9 */
function phoneId(phone: string): string {
  const key = parsePhone(phone);
  return opaqueId('phone', key ? key.areaCode + key.lastDigits : phone.replace(/\D/g, ''));
}

const OPAQUE_ID = /^[0-9a-f]{64}$/;

/** Celular ainda sem confirmação: nada se sabe da pessoa, e nenhum item da base vale para ela */
const toPending = (id: string, phone = ''): UnregisteredEmployee => ({
  id,
  nome: '',
  telefone: phone,
  cadastrado: false,
  ficticio: true,
  isPending: true,
});

/** Quem escreveu, antes da confirmação: com o RM, só o celular; sem ele, o próprio perfil */
export function toContact(profile: Employee): Employee {
  return usesRmIdentity() ? toPending(phoneId(profile.telefone), profile.telefone) : profile;
}

/** Id de quem escreveu, para o log, os bloqueios e os registros. Undefined se o perfil não existe */
export function contactIdOf(profileId: string): string | undefined {
  const profile = findEmployee(profileId);
  return profile && toContact(profile).id;
}

/** Dono de uma conversa gravada; undefined se ela não é da forma de identificação em uso */
export function contactById(id: string): Employee | undefined {
  if (!usesRmIdentity()) return findEmployee(id);
  return OPAQUE_ID.test(id) ? toPending(id) : undefined;
}

/** Nas rotas, o id do perfil de demonstração no lugar do identificador opaco */
export function toProfileId(id: string): string {
  if (!OPAQUE_ID.test(id) || !hasIdentitySecret()) return id;
  return employees.find(({ telefone }) => phoneId(telefone) === id)?.id ?? id;
}

/** O celular está no cadastro? Não diz de quem é */
export async function checkRegistration({ telefone }: Employee): Promise<'registered' | 'unregistered' | 'unavailable'> {
  const phone = parsePhone(telefone);
  if (!phone) return 'unregistered';
  const result = await findRegistration(phone);
  if (!result || result.status === 'unavailable') return 'unavailable';
  return result.status === 'ok' ? 'registered' : 'unregistered';
}

export type VerificationOutcome =
  | { status: 'verified'; identity: Identity }
  /** Os dados não conferem: conta como tentativa */
  | { status: 'mismatch' }
  | { status: 'unavailable' }
  /** Mais de uma pessoa com o mesmo celular e os mesmos dados: não dá para saber quem é */
  | { status: 'ambiguous' };

/** O valor de todos os vínculos, quando é o mesmo. Diferente ou não definido em algum: não definido */
function sharedValue<T>(values: (T | null)[]): T | undefined {
  const [first] = values;
  return values.every((value) => value === first) ? (first ?? undefined) : undefined;
}

function toEmployee(
  contact: Employee,
  links: EmploymentLink[],
  confirmacao: RegisteredEmployee['confirmacao'],
): RegisteredEmployee {
  const [main] = links;
  return {
    id: contact.id,
    nome: main.name,
    primeiroNome: toFirstName(main.name),
    telefone: contact.telefone,
    cadastrado: true,
    cargo: main.jobTitle ?? '',
    nivel: sharedValue(links.map(({ level }) => level)),
    contrato: sharedValue(links.map(({ contractType }) => contractType)),
    area: main.department ?? '',
    unidade: main.companyName ?? '',
    confirmacao,
    ficticio: true,
    isFromRm: true,
  };
}

/** Confere no RM a data (DD/MM/AAAA) e os 3 dígitos do CPF de quem escreveu */
export async function verifyIdentity(contact: Employee, birthDate: string, cpfPrefix: string): Promise<VerificationOutcome> {
  const phone = parsePhone(contact.telefone);
  const day = isoDay(birthDate);
  // Data que não existe: não há o que consultar
  if (!phone || !day) return { status: 'mismatch' };

  const result = await findEmploymentLinks({ ...phone, birthDate: day, cpfPrefix });
  if (!result || result.status === 'unavailable') return { status: 'unavailable' };
  if (result.status === 'not-found') return { status: 'mismatch' };

  const links = result.data;
  const [{ personCode, companyCode, employeeNumber }] = links;
  if (links.some((link) => link.personCode !== personCode)) return { status: 'ambiguous' };
  return {
    status: 'verified',
    identity: {
      personId: opaqueId('person', personCode),
      employee: toEmployee(contact, links, { nascimento: birthDate, digitosCpf: cpfPrefix }),
      ...(links.length === 1 && { rmKey: { companyCode, employeeNumber } }),
      verifiedAt: new Date(),
    },
  };
}
