// Carga do base.json para o banco. Nunca roda na subida da API.
//   servidor: docker compose exec agente-rh-api node dist/scripts/load-knowledge-base.js [--write]
//   desenvolvimento: npm run knowledge:load -- [--write]
// Sem --write, só mostra o que faria. Qualquer outra opção é recusada antes de abrir o banco.
import { parseArgs } from 'node:util';
import { knowledgeItems } from '../data/loader.js';
import { runLoad } from '../knowledge/knowledge-load.js';
import { runKnowledgeCommand } from './knowledge-command.js';

const { values } = parseArgs({ options: { write: { type: 'boolean', default: false } } });

await runKnowledgeCommand((repository) => runLoad(repository, knowledgeItems, values.write, console.log));
