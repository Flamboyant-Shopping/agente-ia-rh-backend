// Compara a base do banco com a do base.json: documentos, ordem, pesos, vetores e as 94 perguntas da avaliação.
// Só lê e não usa o Claude. Saída: 0 igual, 1 diferente ou com erro, 2 faltam vetores no banco.
//   servidor: docker compose run --rm --no-deps -T agente-rh-api node dist/scripts/compare-knowledge-base.js
//   desenvolvimento: npm run knowledge:compare
// No servidor, em um contêiner à parte (run, e não exec): carrega outra cópia do modelo, e a memória é a do contêiner.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { usesSearch, type SearchQuestion } from '../evaluation/search-measure.js';
import { fileKnowledge } from '../knowledge/knowledge-base.js';
import { runCompare } from '../knowledge/knowledge-compare.js';
import { runKnowledgeCommand } from './knowledge-command.js';

// Sem opções: uma opção digitada por engano é recusada
parseArgs({ options: {} });

const questionsFile = new URL('../../test/evaluation/perguntas.json', import.meta.url);
const questions = (JSON.parse(readFileSync(questionsFile, 'utf8')) as SearchQuestion[]).filter(usesSearch);

await runKnowledgeCommand((_repository, published) => runCompare(published, fileKnowledge, questions, console.log));
