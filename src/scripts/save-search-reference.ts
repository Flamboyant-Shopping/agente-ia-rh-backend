// Grava a referência da busca: npm run eval:search-reference -- [--code <pasta>] [--replace]
// Mede as perguntas que passam pela busca nos três modos e grava em test/evaluation/search-reference.json, que o
// avaliar:busca confere. Nunca usa o Claude nem o banco.
//   --code <pasta>  mede o código de outra cópia do projeto (ex.: um git worktree do commit que está no ar)
//   --replace       troca uma referência que já existe; sem ele, só mostra o que mudaria
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { assertNoDatabase, isolateEnvironment } from '../evaluation/isolation.js';
import type { SearchQuestion } from '../evaluation/search-measure.js';
import type { SearchReference } from '../evaluation/search-reference.js';

if (process.env.VITEST) throw new Error('Este script carrega o modelo de embeddings e não pode rodar nos testes.');

// Antes dos imports que leem o .env
isolateEnvironment(process.env, { ANTHROPIC_API_KEY: '' });

const { env } = await import('../env.js');
assertNoDatabase(env);
const { createSearchMeasurer, usesSearch } = await import('../evaluation/search-measure.js');
const { compareWithReference, REFERENCE_PATH, RETRIEVER_NAMES, toOutcome } = await import(
  '../evaluation/search-reference.js'
);
const { buildTopicKeywords } = await import('../knowledge/topic-keywords.js');

const { values: options } = parseArgs({
  options: { code: { type: 'string' }, replace: { type: 'boolean', default: false } },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const codeRoot = options.code === undefined ? root : resolve(options.code);
if (!existsSync(resolve(codeRoot, 'src/rag/retriever.ts'))) {
  throw new Error(`A pasta ${codeRoot} não tem o código do projeto (src/rag/retriever.ts).`);
}
// Os tipos são os deste código. A versão anterior à base substituível ignora os parâmetros a mais (itens e termos dos temas)
const load = (path: string): Promise<unknown> => import(pathToFileURL(resolve(codeRoot, 'src', path)).href);
const loader = (await load('data/loader.ts')) as typeof import('../data/loader.js');
const search = (await load('pipeline/search.ts')) as typeof import('../pipeline/search.js');
const conversation = (await load('pipeline/conversation.ts')) as typeof import('../pipeline/conversation.js');
const normalize = (await load('pipeline/normalize.ts')) as typeof import('../pipeline/normalize.js');
const retrievers = (await load('rag/retriever.ts')) as typeof import('../rag/retriever.js');

const { measure } = createSearchMeasurer(
  {
    findEmployee: loader.findEmployee,
    passesApproved: search.passesApproved,
    passesGenerated: search.passesGenerated,
    FOLLOW_UP: conversation.FOLLOW_UP,
    isFollowUp: conversation.isFollowUp,
    isSpecificCase: conversation.isSpecificCase,
    isCompoundQuestion: conversation.isCompoundQuestion,
    isUncoveredSubject: conversation.isUncoveredSubject,
    mentionsTopic: conversation.mentionsTopic,
    normalizeText: normalize.normalizeText,
  },
  buildTopicKeywords(loader.topics),
);

const questions = (
  JSON.parse(readFileSync(resolve(root, 'test/evaluation/perguntas.json'), 'utf8')) as SearchQuestion[]
).filter(usesSearch);
const current: SearchReference = { embeddingsModel: env.EMBEDDINGS_MODELO, questions: {} };
for (const name of RETRIEVER_NAMES) {
  const retriever = await retrievers.createRetriever(name, { info: () => {} }, loader.knowledgeItems);
  for (const question of questions) {
    (current.questions[question.id] ??= {})[name] = toOutcome(await measure(retriever, question));
  }
}
console.log(`Código medido: ${codeRoot}\nPerguntas: ${questions.length}, em ${RETRIEVER_NAMES.join(', ')}.`);

const destination = resolve(root, REFERENCE_PATH);
const differences = existsSync(destination)
  ? compareWithReference(JSON.parse(readFileSync(destination, 'utf8')) as SearchReference, current)
  : undefined;
if (differences?.length === 0) {
  console.log('A referência gravada já é igual a este resultado. Nada mudou.');
} else if (differences && !options.replace) {
  console.log(`Diferenças para a referência gravada:\n${differences.map((line) => `- ${line}`).join('\n')}`);
  console.error('\nNada foi gravado. Só troque a referência se a mudança na busca foi pedida: repita com --replace.');
  process.exitCode = 1;
} else {
  writeFileSync(destination, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
  console.log(`Referência gravada em ${destination}`);
}
