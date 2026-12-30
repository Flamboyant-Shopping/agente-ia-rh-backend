import { createHmac } from 'node:crypto';
import { env } from '../env.js';

// Identificadores gravados no lugar do telefone e do código da pessoa no RM. Sem a chave (IDENTITY_SECRET), não dá para
// voltar ao número nem conferir um palpite. Trocar a chave desliga as conversas, os bloqueios e os registros antigos.

export const MIN_IDENTITY_SECRET_LENGTH = 32;

const isUsableSecret = (secret: string | undefined): secret is string =>
  secret !== undefined && secret.trim().length >= MIN_IDENTITY_SECRET_LENGTH;

export const hasIdentitySecret = (): boolean => isUsableSecret(env.IDENTITY_SECRET);

/** Devolve a chave. O erro cita só o nome da variável, nunca o valor */
export function requireIdentitySecret(secret = env.IDENTITY_SECRET): string {
  if (!isUsableSecret(secret)) {
    throw new Error(`IDENTITY_SECRET: obrigatória com RM_SOURCE=simulated, com pelo menos ${MIN_IDENTITY_SECRET_LENGTH} caracteres`);
  }
  return secret;
}

/** O tipo entra na conta: o mesmo número nunca dá o mesmo identificador para um telefone e para uma pessoa */
export const opaqueId = (kind: 'phone' | 'person', value: string): string =>
  createHmac('sha256', requireIdentitySecret()).update(`${kind}:${value}`).digest('hex');
