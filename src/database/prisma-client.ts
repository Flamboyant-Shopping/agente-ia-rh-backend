/** Conexões abertas ao mesmo tempo pela API (o banco aceita 20 no total) */
const MAX_CONNECTIONS = 5;
/** Espera máxima por uma conexão: um banco fora do ar não pode travar a subida */
const CONNECTION_TIMEOUT_MS = 5000;

/**
 * Cria o cliente do Prisma. Os imports são feitos só aqui: sem DATABASE_URL, nada do Prisma é carregado.
 * O código em src/generated é criado por npm run db:generate.
 */
export async function createPrismaClient(databaseUrl: string) {
  const [{ PrismaPg }, { PrismaClient }] = await Promise.all([
    import('@prisma/adapter-pg'),
    import('../generated/prisma/client.js'),
  ]);
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  });
  return new PrismaClient({ adapter });
}
