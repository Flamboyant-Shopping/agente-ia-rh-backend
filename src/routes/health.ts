import type { FastifyPluginAsync } from 'fastify';
import { env } from '../env.js';
import { knowledgeStatus } from '../knowledge/knowledge-sync.js';
import { dailyBudget, llmMonitor } from '../pipeline/generator.js';
import { retentionStatus } from '../retention/retention-job.js';
import { rmStatus } from '../rm/monitored-source.js';

// Rota de verificação de saúde da API
export const healthRoutes: FastifyPluginAsync = async (app) => {
  // Chamada a cada poucos segundos pelo Docker e pelo front: só os erros vão para o log
  app.get('/health', { logLevel: 'error' }, async () => ({
    status: 'ok',
    servico: 'agente-ia-rh-backend',
    versao: '0.1.0',
    // Sem chave da Anthropic, o simulador usa respostas roteirizadas
    llm: env.ANTHROPIC_API_KEY ? 'claude' : 'roteirizado',
    modelo: env.ANTHROPIC_API_KEY ? env.ANTHROPIC_MODEL : null,
    gastoHojeUsd: dailyBudget.spentTodayUsd(),
    orcamentoDiarioUsd: dailyBudget.limitUsd,
    // status continua "ok": a API atende com o roteirizado, e o Docker não deve reiniciá-la por isso
    lastLlmCallFailed: llmMonitor.lastCallFailed,
    // Exclusão por prazo: modo, última execução concluída, falha e configuração inválida
    retention: retentionStatus(),
    // Base em uso: origem, quantidade de itens, quando entrou em uso e se a última leitura do banco falhou
    knowledgeBase: knowledgeStatus(),
    // Fonte do RM e se a última consulta deu certo (null antes da primeira). Não consulta o RM
    rm: rmStatus(),
    horario: new Date().toISOString(),
  }));
};
