import { describeError } from '../database/database.js';
import type { KnowledgeRepository, KnowledgeVersionRepository, PublishedKnowledgeRepository } from '../database/knowledge.js';
import { connectKnowledge, type KnowledgeConnection } from '../database/prisma-client.js';
import { env } from '../env.js';

/** Abre a conexão de DATABASE_URL, roda o comando e fecha. O código de saída é o que run devolve, ou 1 com erro */
export async function runKnowledgeCommand(
  run: (
    repository: KnowledgeRepository,
    published: PublishedKnowledgeRepository,
    versions: KnowledgeVersionRepository,
  ) => Promise<number>,
) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL não está definida: este comando precisa do banco.');
    process.exitCode = 1;
    return;
  }
  let connection: KnowledgeConnection | undefined;
  try {
    connection = await connectKnowledge(databaseUrl);
    process.exitCode = await run(connection.repository, connection.published, connection.versions);
  } catch (error) {
    // Sem a URL e sem a senha
    console.error(`O comando parou com erro, sem gravação parcial. Motivo: ${describeError(error, databaseUrl)}`);
    process.exitCode = 1;
  } finally {
    await connection?.disconnect().catch(() => {});
  }
}
