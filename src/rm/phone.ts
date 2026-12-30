import type { PhoneKey } from './rm-source.js';

// Celular no formato das consultas de identificação: DDD e os 8 últimos dígitos. O 9 da frente pode faltar no número que
// chega do WhatsApp, e por isso não entra na comparação.

const COUNTRY_CODE = '55';

/** DDDs em uso no Brasil */
const AREA_CODES = new Set(
  (
    '11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 ' +
    '61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'
  ).split(' '),
);

/** Número sem o código do país; undefined quando é de outro país ou está incompleto */
function toNationalNumber(phone: string): string | undefined {
  const digits = phone.replace(/\D/g, '');
  const hasCountryCode = digits.length === 12 || digits.length === 13;
  if (hasCountryCode) return digits.startsWith(COUNTRY_CODE) ? digits.slice(COUNTRY_CODE.length) : undefined;
  // Com "+", o código do país é obrigatório. Sem ele, 55 no começo é o DDD 55
  return phone.trim().startsWith('+') ? undefined : digits;
}

/** Undefined: o número não pode ser de um celular do cadastro, e nada precisa ser consultado */
export function parsePhone(phone: string): PhoneKey | undefined {
  const national = toNationalNumber(phone);
  if (national === undefined || (national.length !== 10 && national.length !== 11)) return undefined;
  if (national.length === 11 && national[2] !== '9') return undefined;
  const areaCode = national.slice(0, 2);
  return AREA_CODES.has(areaCode) ? { areaCode, lastDigits: national.slice(-8) } : undefined;
}
