// Rascunhos, prévia, aprovação, inativação e histórico da base no banco. Não há rota HTTP para nada disto.
//   servidor: docker compose exec -T agente-rh-api node dist/scripts/manage-knowledge-base.js COMANDO
//   desenvolvimento: npm run knowledge:manage -- COMANDO
// preview, approve e inactivate (menos com --skip-preview) carregam outra cópia do modelo: no servidor, em um contêiner à parte, com
//   docker compose run --rm --no-deps -T agente-rh-api node dist/scripts/manage-knowledge-base.js COMANDO
// Saída: 0 feito, 1 recusado, com erro ou com limite que a prévia mostra descumprido.
import './quiet-dotenv.js';
import { readFileSync } from 'node:fs';
import { usesSearch, type SearchQuestion } from '../evaluation/search-measure.js';
import { parseManageCommand, runManage, type ManageCommand } from '../knowledge/knowledge-manage.js';
import { CommandRefusal } from '../knowledge/knowledge-versions.js';
import { runKnowledgeCommand } from './knowledge-command.js';

function readCommand(): ManageCommand | undefined {
  try {
    return parseManageCommand(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof CommandRefusal)) throw error;
    console.error(error.message);
    process.exitCode = 1;
    return undefined;
  }
}

function readDraftFile(path: string): string {
  try {
    return readFileSync(path === '-' ? 0 : path, 'utf8');
  } catch {
    throw new CommandRefusal(`Não foi possível ler o arquivo do rascunho (${path}). No contêiner, use "--file -" com < ARQUIVO.`);
  }
}

function readQuestions(): SearchQuestion[] {
  const file = new URL('../../test/evaluation/perguntas.json', import.meta.url);
  return (JSON.parse(readFileSync(file, 'utf8')) as SearchQuestion[]).filter(usesSearch);
}

const command = readCommand();
if (command) {
  await runKnowledgeCommand((_repository, published, versions) =>
    runManage(command, { versions, published, readDraftFile, readQuestions, print: console.log, warn: console.error }),
  );
}
