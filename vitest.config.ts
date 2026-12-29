import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Os testes nunca chamam o Claude de verdade, mesmo que o .env tenha a chave,
    // e usam a busca TF-IDF (rápida e sem baixar o modelo de embeddings)
    // DATABASE_URL vazia: nenhum teste acessa o banco do .env
    // RETENTION_MODE off: a exclusão por prazo só roda nos testes que passam a própria configuração
    // KNOWLEDGE_SOURCE file: a base do banco só é usada nos testes que pedem
    // RM_SOURCE none: nenhum teste acessa o RM do .env
    env: {
      ANTHROPIC_API_KEY: '',
      RETRIEVER: 'tfidf',
      DATABASE_URL: '',
      RETENTION_MODE: 'off',
      KNOWLEDGE_SOURCE: 'file',
      RM_SOURCE: 'none',
    },
    // Os testes de embeddings baixam o modelo: rodam só em npm run test:rag
    exclude: [...configDefaults.exclude, 'test/rag/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Scripts manuais e a subida do servidor não rodam nos testes; src/generated é código do Prisma
      exclude: ['src/scripts/**', 'src/server.ts', 'src/generated/**'],
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 80 },
    },
  },
});
