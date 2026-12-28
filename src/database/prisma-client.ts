import type { PrismaClient } from '../generated/prisma/client.js';
import type { DatabaseClient } from './database.js';
import type { KnowledgeRepository, KnowledgeVersionRepository, PublishedKnowledgeRepository } from './knowledge.js';
import { PrismaConversationRepository } from './prisma-conversation-repository.js';
import { PrismaKnowledgeRepository } from './prisma-knowledge-repository.js';
import { PrismaKnowledgeVersionRepository } from './prisma-knowledge-version-repository.js';
import { PrismaPublishedKnowledgeRepository } from './prisma-published-knowledge-repository.js';
import { PrismaRecordsRepository } from './prisma-records-repository.js';
import { PrismaRetentionRepository } from './prisma-retention-repository.js';

/** Conexões abertas ao mesmo tempo pela API (o banco aceita 20 no total) */
const MAX_CONNECTIONS = 5;
/** Espera máxima por uma conexão */
const CONNECTION_TIMEOUT_MS = 5000;
/** Espera máxima por qualquer consulta: sem limite, um banco travado nunca seria percebido como fora do ar */
const QUERY_TIMEOUT_MS = 10_000;

/**
 * Os imports são feitos só aqui: sem DATABASE_URL, nada do Prisma é carregado.
 * O código em src/generated é criado por npm run db:generate.
 */
async function connect(databaseUrl: string, maxConnections: number): Promise<PrismaClient> {
  const [{ PrismaPg }, { PrismaClient }] = await Promise.all([
    import('@prisma/adapter-pg'),
    import('../generated/prisma/client.js'),
  ]);
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    max: maxConnections,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  return new PrismaClient({ adapter });
}

/** Cliente da API */
export async function createPrismaClient(databaseUrl: string): Promise<DatabaseClient> {
  const prisma = await connect(databaseUrl, MAX_CONNECTIONS);
  return {
    $queryRaw: (query, ...values) => prisma.$queryRaw(query, ...values),
    $disconnect: () => prisma.$disconnect(),
    conversations: new PrismaConversationRepository(prisma),
    records: new PrismaRecordsRepository(prisma),
    retention: new PrismaRetentionRepository(prisma),
    knowledge: new PrismaPublishedKnowledgeRepository(prisma),
  };
}

export interface KnowledgeConnection {
  repository: KnowledgeRepository;
  /** Rascunhos, aprovação e histórico */
  versions: KnowledgeVersionRepository;
  /** A base como a API a lê */
  published: PublishedKnowledgeRepository;
  disconnect(): Promise<void>;
}

/** Conexão dos comandos da base, separada da API e com uma conexão só */
export async function connectKnowledge(databaseUrl: string): Promise<KnowledgeConnection> {
  const prisma = await connect(databaseUrl, 1);
  return {
    repository: new PrismaKnowledgeRepository(prisma),
    versions: new PrismaKnowledgeVersionRepository(prisma),
    published: new PrismaPublishedKnowledgeRepository(prisma),
    disconnect: () => prisma.$disconnect(),
  };
}
