import type { DatabaseClient } from './database.js';
import { PrismaConversationRepository } from './prisma-conversation-repository.js';
import { PrismaRecordsRepository } from './prisma-records-repository.js';
import { PrismaRetentionRepository } from './prisma-retention-repository.js';

/** Conexões abertas ao mesmo tempo pela API (o banco aceita 20 no total) */
const MAX_CONNECTIONS = 5;
/** Espera máxima por uma conexão */
const CONNECTION_TIMEOUT_MS = 5000;
/** Espera máxima por qualquer consulta: sem limite, um banco travado nunca seria percebido como fora do ar */
const QUERY_TIMEOUT_MS = 10_000;

/**
 * Cria o cliente do Prisma. Os imports são feitos só aqui: sem DATABASE_URL, nada do Prisma é carregado.
 * O código em src/generated é criado por npm run db:generate.
 */
export async function createPrismaClient(databaseUrl: string): Promise<DatabaseClient> {
  const [{ PrismaPg }, { PrismaClient }] = await Promise.all([
    import('@prisma/adapter-pg'),
    import('../generated/prisma/client.js'),
  ]);
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  const prisma = new PrismaClient({ adapter });
  return {
    $queryRaw: (query, ...values) => prisma.$queryRaw(query, ...values),
    $disconnect: () => prisma.$disconnect(),
    conversations: new PrismaConversationRepository(prisma),
    records: new PrismaRecordsRepository(prisma),
    retention: new PrismaRetentionRepository(prisma),
  };
}
