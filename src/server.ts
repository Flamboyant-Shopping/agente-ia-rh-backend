import { buildApp } from './app.js';
import { employees } from './data/loader.js';
import { env } from './env.js';
import { currentKnowledgeBase } from './knowledge/knowledge-base.js';

// Inicializa o servidor HTTP
async function main() {
  const app = await buildApp();

  // Ctrl+C (SIGINT) e SIGTERM fecham o servidor antes de sair
  for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sinal, async () => {
      app.log.info(`${sinal} recebido, encerrando o servidor`);
      await app.close();
      process.exit(0);
    });
  }

  try {
    await app.listen({ port: env.PORT, host: env.HOST });
  } catch (erro) {
    app.log.error(erro);
    process.exit(1);
  }

  const comClaude = Boolean(env.ANTHROPIC_API_KEY);
  app.log.info(
    {
      porta: env.PORT,
      llm: comClaude ? 'claude' : 'roteirizado',
      modelo: comClaude ? env.ANTHROPIC_MODEL : undefined,
      orcamentoDiarioUsd: env.LLM_ORCAMENTO_DIARIO_USD,
      itensNaBase: currentKnowledgeBase().items.length,
      perfis: employees.length,
    },
    'API pronta',
  );
}

main().catch((erro) => {
  console.error('Falha ao iniciar o servidor:', erro);
  process.exit(1);
});
