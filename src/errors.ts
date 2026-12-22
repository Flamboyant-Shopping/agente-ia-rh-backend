import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';

// Mensagens do zod em português
z.config(z.locales.ptBR());

/** Erro com status HTTP e mensagem que pode ir para o cliente */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Valida a entrada com zod; falha com 400 e a mensagem do primeiro campo inválido */
export function validateInput<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const field = issue.path.join('.');
  throw new HttpError(400, field ? `Campo "${field}": ${issue.message}` : issue.message);
}

// Erros do próprio Fastify que podem ir para o cliente, já traduzidos
const FASTIFY_ERRORS: Record<string, string> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'O corpo da requisição passou do limite de 10 KB.',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'Envie o corpo da requisição em JSON.',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'O corpo da requisição em JSON está vazio.',
  FST_ERR_CTP_INVALID_JSON_BODY: 'O corpo da requisição não é um JSON válido.',
};

/** Erros sempre em JSON { erro } em português, sem stack trace nem detalhes internos */
export function registerErrorHandlers(app: FastifyInstance) {
  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ erro: 'Rota não encontrada.' });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.status).send({ erro: error.message });
    }
    const translated = error.code ? FASTIFY_ERRORS[error.code] : undefined;
    if (translated) {
      return reply.code(error.statusCode ?? 400).send({ erro: translated });
    }
    if (error instanceof SyntaxError) {
      return reply.code(400).send({ erro: FASTIFY_ERRORS.FST_ERR_CTP_INVALID_JSON_BODY });
    }
    request.log.error({ err: error }, 'Erro não tratado');
    return reply.code(500).send({ erro: 'Erro interno. Tente novamente em instantes.' });
  });
}
