import { z } from 'zod';
import { toContractType, toLevel } from './employee-profile.js';
import type { EmploymentLink } from './rm-source.js';

// Único lugar que conhece as colunas das consultas de identificação

const registrationSchema = z.array(z.object({ QTD_VINCULOS: z.number().int().min(0) })).length(1);

const text = z.string().trim().nullable();

const linkSchema = z.object({
  CODCOLIGADA: z.number().int().min(0),
  // Em texto, com os zeros à esquerda. Só os espaços do fim saem
  CHAPA: z
    .string()
    .regex(/^\S{1,16}\s*$/)
    .transform((value) => value.trimEnd()),
  CODPESSOA: z.number().int(),
  NOME: z.string().trim().min(1),
  CODTIPO: text,
  CARGO: text,
  SECAO: text,
  COLIGADA: text,
});

/** Vínculos com o celular; undefined se algo estiver fora do formato */
export function toRegistrationCount(rows: readonly unknown[]): number | undefined {
  const parsed = registrationSchema.safeParse(rows);
  return parsed.success ? parsed.data[0].QTD_VINCULOS : undefined;
}

/** Um vínculo por linha; undefined se algo estiver fora do formato. O erro do zod não sai daqui: pode citar dados */
export function toEmploymentLinks(rows: readonly unknown[]): EmploymentLink[] | undefined {
  const parsed = z.array(linkSchema).safeParse(rows);
  if (!parsed.success) return undefined;
  return parsed.data.map((row) => {
    const contractType = toContractType(row.CODTIPO);
    return {
      companyCode: row.CODCOLIGADA,
      employeeNumber: row.CHAPA,
      personCode: String(row.CODPESSOA),
      name: row.NOME,
      contractType,
      level: toLevel(row.CARGO, contractType),
      jobTitle: row.CARGO,
      department: row.SECAO,
      companyName: row.COLIGADA,
    };
  });
}
