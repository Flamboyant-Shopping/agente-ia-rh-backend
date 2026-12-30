import { parsePhone } from '../../src/rm/phone.js';
import type { IdentityKey } from '../../src/rm/rm-source.js';
import type { SimulatedLink, SimulatedPerson } from '../../src/rm/simulated-source.js';
import { isoDay } from '../../src/rm/sql-day.js';

// Pessoas fictícias para as situações da identificação que os perfis de demonstração não têm. O celular é o do perfil Bruno,
// que é de onde as mensagens do teste vêm

export const BRUNO_PHONE = '+55 62 90000-0002';

export const simulatedLink = (changes: Partial<SimulatedLink> = {}): SimulatedLink => ({
  employeeNumber: '00901',
  statusCode: 'A',
  contractCode: 'N',
  jobTitle: 'ANALISTA DE TESTE',
  ...changes,
});

export const simulatedPerson = (changes: Partial<SimulatedPerson> = {}): SimulatedPerson => ({
  personCode: 9901,
  name: 'MARINA FICTICIA TESTE',
  phone: BRUNO_PHONE,
  birthDate: '20/06/1988',
  cpfPrefix: '654',
  department: 'SECAO FICTICIA',
  companyName: 'EMPRESA FICTICIA',
  links: [simulatedLink()],
  ...changes,
});

/** A mensagem de confirmação da pessoa */
export const verificationOf = ({ birthDate, cpfPrefix }: SimulatedPerson) => `${birthDate}, ${cpfPrefix}`;

/** Os dados da pessoa no formato da consulta */
export function identityOfPerson({ phone, birthDate, cpfPrefix }: SimulatedPerson): IdentityKey {
  const [key, day] = [parsePhone(phone), isoDay(birthDate)];
  if (!key || !day) throw new Error('Pessoa fictícia com telefone ou nascimento fora do formato');
  return { ...key, birthDate: day, cpfPrefix };
}
