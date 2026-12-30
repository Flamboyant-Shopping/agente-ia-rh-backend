import { dirname, join } from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { DatabaseConnection, setDatabase, type DatabaseClientFactory } from './database/database.js';
import { ConversationRecorder } from './database/conversation-recorder.js';
import { setConversationRecorder } from './pipeline/conversation-persistence.js';
import type { StateStorage } from './storage/storage.js';
import { FileStateStorage } from './storage/file-storage.js';
import { RuntimeState } from './storage/runtime-state.js';
import { StateReconciliation } from './storage/state-reconciliation.js';
import { env } from './env.js';
import { registerErrorHandlers } from './errors.js';
import { findLegacyEnvVars } from './legacy-env.js';
import { buildLoggerOptions } from './logger-options.js';
import { dailyBudget, llmMonitor, type AnswerGenerator } from './pipeline/generator.js';
import { buildKnowledgeBase, fileKnowledge, setKnowledgeBase, type KnowledgeBase } from './knowledge/knowledge-base.js';
import { FileKnowledgeCopy, type KnowledgeCopy } from './knowledge/knowledge-copy.js';
import { KnowledgeSync, setKnowledgeSync } from './knowledge/knowledge-sync.js';
import { setGenerator } from './pipeline/pipeline.js';
import { isConversationExpired, parseRetentionPolicy, type RetentionEnv } from './retention/policy.js';
import { RetentionJob, setRetentionJob } from './retention/retention-job.js';
import { createRmSource } from './rm/create-rm-source.js';
import { MonitoredRmSource, setRmSource } from './rm/monitored-source.js';
import type { RmSource } from './rm/rm-source.js';
import { requireIdentitySecret } from './security/identity.js';
import { healthRoutes } from './routes/health.js';
import { knowledgeBaseRoutes } from './routes/knowledge-base.js';
import { chatRoutes } from './routes/chat.js';

interface OpcoesApp {
  /** false desliga os logs (usado nos testes) */
  logger?: boolean;
  /** Gerador da camada 7; sem ele, o padrão pela configuração do .env */
  gerador?: AnswerGenerator;
  /** Base já montada; sem ela, a de KNOWLEDGE_SOURCE com a busca de RETRIEVER (com embeddings, indexa os itens ao subir) */
  knowledgeBase?: KnowledgeBase;
  /** Base lida do banco, com a cópia em outro lugar, para os testes; sem ela, vale KNOWLEDGE_SOURCE */
  databaseKnowledge?: { copy: KnowledgeCopy };
  /** Onde fica o gasto do dia e os bloqueios; sem ele, o arquivo de ESTADO_ARQUIVO (os testes usam a memória) */
  armazenamento?: StateStorage;
  /** Banco com cliente falso, para os testes; sem ele, o de DATABASE_URL (vazia: sem banco) */
  database?: { url: string; createClient: DatabaseClientFactory };
  /** Configuração da exclusão por prazo, para os testes; sem ela, as variáveis RETENTION_* */
  retention?: RetentionEnv;
  /** Fonte do RM, para os testes; sem ela, a de RM_SOURCE */
  rmSource?: RmSource;
}

/** Espera máxima pelo banco antes de atender: depois disso, a conciliação termina em segundo plano */
export const STARTUP_WAIT_MS = 3_000;

async function waitAtMost(work: Promise<void>, timeoutMs: number) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([work, timeout]);
  clearTimeout(timer);
}

// Cria e configura a instância do Fastify
export async function buildApp(opcoes: OpcoesApp = {}) {
  // Com a identificação pelo RM, os registros levam um identificador feito com a chave: sem ela, a API não sobe
  if ((opcoes.rmSource?.kind ?? env.RM_SOURCE) === 'simulated') requireIdentitySecret();

  const app = Fastify({
    // Corpo das requisições limitado a 10 KB
    bodyLimit: 10 * 1024,
    logger: opcoes.logger === false ? false : buildLoggerOptions(env.NODE_ENV),
  });

  // Migração para o inglês: avisa quando o ambiente ainda usa o nome antigo de uma variável (src/legacy-env.ts)
  for (const { legacyName, newName } of findLegacyEnvVars(process.env)) {
    app.log.warn({ legacyName, newName }, 'legacy environment variable in use: rename it');
  }

  // Falhas do Claude e a volta dele vão para o log da API
  llmMonitor.setLogger({
    error: (fields, message) => app.log.error(fields, message),
    info: (fields, message) => app.log.info(fields, message),
  });
  setGenerator(opcoes.gerador);
  const readsDatabaseKnowledge =
    !opcoes.knowledgeBase && (opcoes.databaseKnowledge !== undefined || env.KNOWLEDGE_SOURCE === 'database');
  // No híbrido, sem o modelo de embeddings a API sobe só com a busca por palavras, com erro no log.
  // A base do banco é montada mais abaixo, depois da conexão
  if (!readsDatabaseKnowledge) {
    setKnowledgeBase(
      opcoes.knowledgeBase ??
        (await buildKnowledgeBase(fileKnowledge, {
          info: (mensagem) => app.log.info(mensagem),
          error: (mensagem) => app.log.error(mensagem),
        })),
    );
  }

  // Banco opcional: a subida espera pouco por ele, e a conexão tenta de novo sozinha em segundo plano. Os onClose rodam
  // do último para o primeiro, então o primeiro (registrado antes do hook do estado) fecha o banco depois da última gravação
  const databaseUrl = opcoes.database?.url ?? env.DATABASE_URL;
  const databaseLogger = {
    info: (message: string) => app.log.info(message),
    warn: (message: string) => app.log.warn(message),
    error: (message: string) => app.log.error(message),
  };
  const database = databaseUrl
    ? new DatabaseConnection(databaseUrl, databaseLogger, opcoes.database?.createClient)
    : undefined;
  setDatabase(database);
  const knowledgeSync = readsDatabaseKnowledge
    ? new KnowledgeSync({
        repository: () => database?.availableClient()?.knowledge,
        // Na mesma pasta do estado, a única com escrita no contêiner
        copy: opcoes.databaseKnowledge?.copy ?? new FileKnowledgeCopy(join(dirname(env.ESTADO_ARQUIVO), 'knowledge-base.json')),
        maxAgeMs: env.KNOWLEDGE_COPY_MAX_AGE_HOURS * 60 * 60_000,
        logger: databaseLogger,
      })
    : undefined;
  setKnowledgeSync(knowledgeSync);
  const retentionPolicy = parseRetentionPolicy(opcoes.retention ?? env);
  // Conversas no banco: gravadas depois de cada resposta e retomadas quando a sessão não está em memória
  const recorder =
    database &&
    new ConversationRecorder(database, databaseLogger, (lastMessageAt) => isConversationExpired(retentionPolicy, lastMessageAt));
  setConversationRecorder(recorder);
  // Gasto do dia, bloqueios e as listas de alertas e lacunas: juntados com o banco no primeiro contato
  const reconciliation = database && new StateReconciliation(database, dailyBudget, databaseLogger);
  const registro = { warn: (mensagem: string) => app.log.warn(mensagem) };
  const storage = opcoes.armazenamento ?? new FileStateStorage(env.ESTADO_ARQUIVO, registro);
  setRetentionJob(undefined);
  if (database && recorder && reconciliation) {
    // Exclusão por prazo: chamada a cada verificação do banco, roda uma vez por dia
    const retention = new RetentionJob({
      policy: retentionPolicy,
      repository: () => database.availableClient()?.retention,
      isStateReconciled: () => reconciliation.isReconciled(),
      storage,
      logger: {
        info: (fields, message) => app.log.info(fields, message),
        error: (fields, message) => app.log.error(fields, message),
      },
    });
    retention.logConfiguration();
    setRetentionJob(retention);
    database.onCheckOk = () => {
      void reconciliation.sync().then(() => retention.tick());
      recorder.flush();
      void knowledgeSync?.sync();
    };
    app.addHook('onClose', () => database.stop());
    // Rodam antes do hook acima: esperam as gravações pendentes com a conexão ainda aberta
    app.addHook('onClose', () => recorder.waitForWrites());
    app.addHook('onClose', () => reconciliation.waitForWrites());
    app.addHook('onClose', () => retention.stop());
  }
  // Mesmo sem banco: há um temporizador para parar
  app.addHook('onClose', async () => knowledgeSync?.stop());

  // Gasto do dia e bloqueios voltam do armazenamento; arquivo ausente ou ilegível sobe vazio, com aviso no log
  const estado = new RuntimeState(storage, dailyBudget, registro, reconciliation);
  await estado.load();
  if (database && reconciliation) {
    // Só depois do arquivo: a conciliação compara os dois
    database.start();
    await waitAtMost(reconciliation.sync(), STARTUP_WAIT_MS);
    if (dailyBudget.isSuspended()) {
      app.log.error(
        '[state] state file missing or unreadable and database unavailable: Claude is suspended until the database answers, and previous lockouts are unknown',
      );
    }
  }
  // Depois da espera acima: com o banco fora do ar, a base vem da última cópia; sem ela, a API atende sem base
  await knowledgeSync?.start();
  // Ao fechar (Ctrl+C, SIGTERM), espera a última gravação terminar
  app.addHook('onClose', async () => {
    estado.shutdown();
    await estado.waitForWrites();
  });

  // RM, só para leitura. Nada aqui conecta: o pool abre na primeira consulta. O chat só usa a fonte simulada (rm/chat-source.ts)
  const rmSource = new MonitoredRmSource(opcoes.rmSource ?? createRmSource(env), {
    info: (fields, message) => app.log.info(fields, message),
    warn: (fields, message) => app.log.warn(fields, message),
  });
  setRmSource(rmSource);
  app.addHook('onClose', () => rmSource.close());

  registerErrorHandlers(app);
  await app.register(cors, { origin: env.CORS_ORIGIN });

  // Todas as rotas ficam sob o prefixo /api
  await app.register(healthRoutes, { prefix: '/api' });
  await app.register(knowledgeBaseRoutes, { prefix: '/api' });
  await app.register(chatRoutes, { prefix: '/api' });

  return app;
}
