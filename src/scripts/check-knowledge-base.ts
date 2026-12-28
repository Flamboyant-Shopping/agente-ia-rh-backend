// Confere se o banco tem o mesmo conteúdo do base.json, campo a campo. Só lê; sai com código 1 se algo for diferente.
//   servidor: docker compose exec agente-rh-api node dist/scripts/check-knowledge-base.js
//   desenvolvimento: npm run knowledge:check
import { parseArgs } from 'node:util';
import { knowledgeItems } from '../data/loader.js';
import { runCheck } from '../knowledge/knowledge-check.js';
import { runKnowledgeCommand } from './knowledge-command.js';

// Sem opções: uma opção digitada por engano é recusada
parseArgs({ options: {} });

await runKnowledgeCommand((repository) => runCheck(repository, knowledgeItems, console.log));
