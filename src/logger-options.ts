import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Procura o pacote sem carregá-lo, do mesmo jeito que o pino procura o transporte */
export function isPackageInstalled(name: string): boolean {
  try {
    require.resolve(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Formato do log: legível (pino-pretty) só fora de produção e com o pacote instalado; nos outros casos, JSON.
 * O pino-pretty é dependência de desenvolvimento: numa instalação sem elas (ex.: Docker), a API precisa subir sem ele.
 */
export function buildLoggerOptions(nodeEnv: string, isInstalled: (name: string) => boolean = isPackageInstalled) {
  // true: log padrão do Fastify, em JSON
  if (nodeEnv === 'production' || !isInstalled('pino-pretty')) return true;
  return {
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
    },
  };
}
