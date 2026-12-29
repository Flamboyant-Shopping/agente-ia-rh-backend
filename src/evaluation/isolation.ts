// Isolamento das avaliações: nenhuma delas pode ler ou gravar no banco, mesmo com DATABASE_URL no .env, a base é
// sempre a do base.json e o RM fica desligado.
// Este arquivo não importa o env.ts de propósito: precisa rodar antes dele.

/**
 * Ajusta as variáveis antes de o env.ts carregar. O dotenv não troca uma variável já definida, nem vazia, então estes
 * valores vencem os do .env. O buscador padrão é o híbrido, o único com limites; o do terminal continua valendo.
 */
export function isolateEnvironment(target: NodeJS.ProcessEnv, overrides: Record<string, string> = {}) {
  Object.assign(target, { DATABASE_URL: '', KNOWLEDGE_SOURCE: 'file', RETENTION_MODE: 'off', RM_SOURCE: 'none', ...overrides });
  target.RETRIEVER ??= 'hibrido';
}

/** Segunda barreira, depois de o env.ts carregar: melhor não avaliar do que gravar conversas de teste no banco */
export function assertNoDatabase(env: { DATABASE_URL?: string }) {
  if (env.DATABASE_URL) throw new Error('A avaliação não pode rodar com DATABASE_URL definida.');
}
