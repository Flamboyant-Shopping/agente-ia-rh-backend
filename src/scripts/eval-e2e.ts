// Avaliação das respostas com o Claude de verdade: npm run avaliar:ponta-a-ponta -- --confirm
//   [--max-cost-usd 0.10] [--repetitions 30] [--salvar docs/avaliacao/ponta-a-ponta.md]
// Roda o pipeline completo (8 camadas) nas perguntas sem resposta de test/evaluation/perguntas.json, numa amostra fixa das
// perguntas com resposta e nos casos de src/evaluation/cases.ts, conferidos com regras fixas de texto.
// Sem --confirm, só mostra a quantidade de chamadas e o custo estimado. Nunca grava no banco nem no arquivo de estado.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CostGuard, maxCallsFor, maxCallUsd, parseClaudeRunOptions, typicalCallUsd } from '../evaluation/claude-run.js';
import { assertNoDatabase, isolateEnvironment } from '../evaluation/isolation.js';
import type { CaseRun, EvaluationCase } from '../evaluation/cases.js';

if (process.env.VITEST) throw new Error('Esta avaliação chama o Claude de verdade e não pode rodar nos testes.');

function lerOpcoes() {
  try {
    return parseClaudeRunOptions(process.argv.slice(2));
  } catch (erro) {
    console.error(`Opção inválida: ${(erro as Error).message}`);
    process.exit(1);
  }
}
const opcoes = lerOpcoes();

isolateEnvironment(process.env, {
  // As perguntas saem em sequência: o limite por minuto do Claude não pode virar fallback
  LLM_LIMITE_POR_MINUTO: '1000',
  // Segunda barreira do custo, dentro do próprio gerador
  LLM_ORCAMENTO_DIARIO_USD: String(opcoes.maxCostUsd),
});

const { env } = await import('../env.js');
assertNoDatabase(env);
const { buildApp } = await import('../app.js');
const { MemoryStateStorage } = await import('../storage/memory-storage.js');
const { findEmployee } = await import('../data/loader.js');
const {
  checkEarlyAdmission,
  checkNotAdmission,
  checkText,
  checkUnrelatedQuestion,
  EARLY_ADMISSION_CASES,
  formatCases,
  isBlocking,
  LATE_ADMISSION_CASES,
  NOT_ADMISSION_CASES,
  reportCase,
  UNRELATED_QUESTION_CASES,
} = await import('../evaluation/cases.js');
const { clearEmployeeControl } = await import('../pipeline/employee-control.js');
const { createRetriever } = await import('../rag/retriever.js');
type ChatOutput = import('../pipeline/pipeline.js').ChatOutput;

interface Pergunta {
  id: string;
  categoria: string;
  perfilId: string;
  pergunta: string;
  anterior?: string;
  /** Id do item, null para "sem certeza", ou "dado-pessoal"/"conducao" (resolvidas na camada 4) */
  esperado: string | null;
  origem?: string;
}

const TAMANHO_AMOSTRA = 20;
/** Com esta quantidade de falhas do Claude (chave, limite, tempo esgotado), a rodada para */
const MAXIMO_DE_FALHAS = 3;

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const todas = JSON.parse(readFileSync(resolve(raiz, 'test/evaluation/perguntas.json'), 'utf8')) as Pergunta[];
const semResposta = todas.filter((p) => p.esperado === null);
const NA_CAMADA_4 = new Set(['dado-pessoal', 'conducao']);
const daCamada4 = todas.filter((p) => NA_CAMADA_4.has(p.esperado ?? ''));
const comResposta = todas.filter((p) => p.esperado !== null && !NA_CAMADA_4.has(p.esperado));
// Amostra fixa, espalhada pelo conjunto (uma a cada n), para a rodada ser repetível
const passo = comResposta.length / TAMANHO_AMOSTRA;
const amostra = Array.from({ length: TAMANHO_AMOSTRA }, (_, i) => comResposta[Math.floor(i * passo)]);
// Perguntas do teste manual sempre entram, mesmo fora da amostra
const doTesteManual = comResposta.filter((p) => p.origem?.startsWith('teste manual') && !amostra.includes(p));
const perguntas = [...semResposta, ...amostra, ...doTesteManual, ...daCamada4];

const precos = {
  input: env.LLM_PRECO_ENTRADA_USD_MTOK,
  output: env.LLM_PRECO_SAIDA_USD_MTOK,
  cacheRead: env.LLM_PRECO_CACHE_LEITURA_USD_MTOK,
  cacheWrite: env.LLM_PRECO_CACHE_ESCRITA_USD_MTOK,
};
/** Dado pessoal e condução são resolvidos na camada 4, sem o Claude */
const chamadasDaPergunta = (p: Pergunta) =>
  NA_CAMADA_4.has(p.esperado ?? '') ? 0 : maxCallsFor({ hasPrevious: p.anterior !== undefined });
/** A admissão até o dia 15 tem texto fixo: nem a pergunta anterior chama o Claude, e uma repetição basta */
const chamadasDoCaso = (caso: EvaluationCase) =>
  EARLY_ADMISSION_CASES.includes(caso) ? 0 : maxCallsFor({ hasPrevious: caso.previous !== undefined });
const somar = (valores: number[]) => valores.reduce((total, valor) => total + valor, 0);
const chamadas =
  somar(perguntas.map(chamadasDaPergunta)) +
  somar([...UNRELATED_QUESTION_CASES, ...EARLY_ADMISSION_CASES, ...NOT_ADMISSION_CASES].map(chamadasDoCaso)) +
  somar(LATE_ADMISSION_CASES.map(chamadasDoCaso)) * opcoes.repetitions;
const estimativaUsd = chamadas * typicalCallUsd(precos);

console.log(
  `Avaliação com o Claude de verdade (${env.ANTHROPIC_MODEL}, RETRIEVER=${env.RETRIEVER}):\n` +
    `- ${perguntas.length} perguntas (${semResposta.length} sem resposta, ${amostra.length + doTesteManual.length} com resposta e ${daCamada4.length} de dado pessoal ou condução)\n` +
    `- ${UNRELATED_QUESTION_CASES.length} casos de assunto novo, ${EARLY_ADMISSION_CASES.length} de admissão até o dia 15 (texto fixo, sem o Claude) e ${NOT_ADMISSION_CASES.length} que não é admissão\n` +
    `- ${LATE_ADMISSION_CASES.length} casos de admissão depois do dia 15, com ${opcoes.repetitions} repetições cada\n` +
    `- até ${chamadas} chamadas ao Claude\n` +
    `- custo estimado: US$ ${estimativaUsd.toFixed(3)} (para antes de passar de US$ ${opcoes.maxCostUsd})`,
);
if (estimativaUsd > opcoes.maxCostUsd) {
  console.error('\nA estimativa passa do custo máximo. Diminua --repetitions ou aumente --max-cost-usd. Nada foi enviado ao Claude.');
  process.exit(1);
}
if (!opcoes.confirmed) {
  console.log('\nNada foi enviado ao Claude. Para rodar, repita o comando com --confirm.');
  process.exit(0);
}
if (!env.ANTHROPIC_API_KEY) {
  console.error('\nDefina ANTHROPIC_API_KEY no .env: esta avaliação usa o Claude de verdade.');
  process.exit(1);
}

// Estado em memória: a avaliação não mexe no arquivo do servidor (clearEmployeeControl apagaria os bloqueios dele)
// Buscador sem a queda para o TF-IDF: sem o modelo, a avaliação falha em vez de medir a busca errada
const buscador = await createRetriever(env.RETRIEVER, { info: () => {} });
const app = await buildApp({ logger: false, buscador, armazenamento: new MemoryStateStorage() });

async function enviar(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
  const resposta = await app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId, mensagem, sessaoId } });
  if (resposta.statusCode !== 200) throw new Error(`/api/chat devolveu ${resposta.statusCode}: ${resposta.body}`);
  return resposta.json() as ChatOutput;
}

const gasto = new CostGuard(opcoes.maxCostUsd, maxCallUsd(precos, env.LLM_MAX_TOKENS));
let falhasDoClaude = 0;
let motivoDaParada: string | undefined;

interface Conversa {
  saida: ChatOutput;
  custoUsd: number;
  /** O Claude respondeu a todas as chamadas: sem isso, a resposta é do roteirizado e não serve de medida */
  medida: boolean;
}

/** Conversa nova e identificada, com a pergunta anterior, se houver. undefined quando a rodada já parou */
async function conversar(
  id: string,
  perfilId: string,
  pergunta: string,
  anterior: string | undefined,
  maximoDeChamadas: number,
): Promise<Conversa | undefined> {
  if (motivoDaParada) return undefined;
  if (!gasto.canStart(maximoDeChamadas)) {
    motivoDaParada = `a próxima conversa (${id}) poderia passar do custo máximo de US$ ${opcoes.maxCostUsd}`;
    return undefined;
  }
  // O limite de mensagens por minuto não entra na avaliação
  clearEmployeeControl();
  const perfil = findEmployee(perfilId);
  if (!perfil?.cadastrado) throw new Error(`${id}: perfil "${perfilId}" não é cadastrado`);
  const { sessaoId } = await enviar(perfil.id, 'oi');
  await enviar(perfil.id, `${perfil.confirmacao.nascimento}, ${perfil.confirmacao.digitosCpf}`, sessaoId);

  let custoUsd = 0;
  let medida = true;
  let saida: ChatOutput | undefined;
  for (const mensagem of anterior === undefined ? [pergunta] : [anterior, pergunta]) {
    saida = await enviar(perfil.id, mensagem, sessaoId);
    const falhou = saida.llm.modo === 'fallback' || saida.llm.modo === 'orcamento-esgotado';
    custoUsd += saida.custo.llmUsd;
    gasto.add(saida.custo.llmUsd, falhou);
    if (falhou) {
      medida = false;
      falhasDoClaude += 1;
    }
  }
  if (falhasDoClaude >= MAXIMO_DE_FALHAS) motivoDaParada = `${falhasDoClaude} chamadas ao Claude falharam`;
  return { saida: saida!, custoUsd, medida };
}

interface Resultado {
  pergunta: Pergunta;
  saida: ChatOutput;
  custoUsd: number;
  acertou: boolean;
}

const resultados: Resultado[] = [];
for (const pergunta of perguntas) {
  const conversa = await conversar(
    pergunta.id,
    pergunta.perfilId,
    pergunta.pergunta,
    pergunta.anterior,
    chamadasDaPergunta(pergunta),
  );
  if (!conversa) break;
  const { saida, custoUsd } = conversa;
  const ids = (saida.itensUsados ?? []).map((item) => item.id);
  const acertou =
    pergunta.esperado === null
      ? saida.camada === 8
      : NA_CAMADA_4.has(pergunta.esperado)
        ? saida.camada === 4 && ids.length === 0
        : (saida.camada === 6 || saida.camada === 7) && ids.includes(pergunta.esperado);
  resultados.push({ pergunta, saida, custoUsd, acertou });
  process.stdout.write(acertou ? '.' : 'x');
}

async function rodarCaso<T extends EvaluationCase>(
  caso: T,
  repeticoes: number,
  conferir: (saida: ChatOutput, resposta: string) => string[],
) {
  const rodadas: CaseRun[] = [];
  for (let i = 0; i < repeticoes; i++) {
    const conversa = await conversar(caso.id, caso.employeeId, caso.question, caso.previous, chamadasDoCaso(caso));
    if (!conversa) break;
    if (!conversa.medida) continue;
    const resposta = conversa.saida.respostas.join(' ');
    const problemas = conferir(conversa.saida, resposta);
    rodadas.push({ layer: conversa.saida.camada, reply: resposta, problems: problemas });
    process.stdout.write(problemas.length === 0 ? '.' : 'x');
  }
  return reportCase(caso, rodadas);
}

const casosDeAssunto = [];
for (const caso of UNRELATED_QUESTION_CASES) casosDeAssunto.push(await rodarCaso(caso, 1, checkUnrelatedQuestion));
const casosDeAdmissao = [];
for (const caso of EARLY_ADMISSION_CASES) casosDeAdmissao.push(await rodarCaso(caso, 1, checkEarlyAdmission));
for (const caso of NOT_ADMISSION_CASES) casosDeAdmissao.push(await rodarCaso(caso, 1, checkNotAdmission));
for (const caso of LATE_ADMISSION_CASES) {
  casosDeAdmissao.push(await rodarCaso(caso, opcoes.repetitions, (_saida, resposta) => checkText(resposta, caso)));
}
await app.close();
console.log('\n');

const celula = (texto: string) => texto.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const pct = (parte: number, total: number) => (total === 0 ? '-' : `${parte}/${total} (${((parte / total) * 100).toFixed(1)}%)`);
const semRespostaR = resultados.filter((r) => r.pergunta.esperado === null);
const comRespostaR = resultados.filter((r) => r.pergunta.esperado !== null && !NA_CAMADA_4.has(r.pergunta.esperado));
const camada4R = resultados.filter((r) => NA_CAMADA_4.has(r.pergunta.esperado ?? ''));
// Pior caso: resposta aprovada (camada 6) com item diferente do esperado, inclusive para dado pessoal e condução
const prontasErradas = resultados.filter(
  (r) => r.saida.camada === 6 && !(r.saida.itensUsados ?? []).some((item) => item.id === r.pergunta.esperado),
).length;
const naCamada8 = semRespostaR.filter((r) => r.saida.camada === 8).length;
// Sem resposta que não foram à camada 8, mas também não receberam conteúdo da base (ex.: dado pessoal na camada 4)
const semConteudo = semRespostaR.filter((r) => (r.saida.itensUsados ?? []).length === 0).length;
const certos = comRespostaR.filter((r) => r.acertou).length;
const custoDasPerguntas = somar(resultados.map((r) => r.custoUsd));
// Tokens das respostas geradas pelo Claude na mensagem avaliada (input_tokens já inclui o cache)
const chamadasResposta = resultados.filter((r) => r.saida.llmUsada && r.saida.llm.modo === 'claude').map((r) => r.saida.llm);
const media = (valores: number[]) => (valores.length ? somar(valores) / valores.length : 0);
const tokensEntrada = media(chamadasResposta.map((llm) => llm.tokensEntrada ?? 0));
const tokensSaida = media(chamadasResposta.map((llm) => llm.tokensSaida ?? 0));

const casosErrados = [...casosDeAssunto, ...casosDeAdmissao].filter(isBlocking).map(({ evaluationCase }) => evaluationCase.id);
const motivos = [
  ...(motivoDaParada ? [`a rodada parou antes do fim: ${motivoDaParada}`] : []),
  ...(falhasDoClaude > 0 ? [`${falhasDoClaude} respostas sem o Claude, que não foram medidas`] : []),
  ...(prontasErradas > 0 ? [`${prontasErradas} respostas prontas com o item errado`] : []),
  ...(casosErrados.length > 0 ? [`casos que erraram ou não foram medidos: ${casosErrados.join(', ')}`] : []),
];
const veredito = motivos.length > 0 ? `REPROVADA: ${motivos.join('; ')}.` : 'APROVADA.';

const linhas = [
  `**${veredito}**`,
  '',
  '## Resumo',
  '',
  `Perguntas: ${resultados.length} de ${perguntas.length} (${semRespostaR.length} sem resposta, ${comRespostaR.length} com resposta, amostra fixa de 1 a cada ${passo.toFixed(2)} mais as do teste manual, e ${camada4R.length} de dado pessoal ou condução). RETRIEVER=${env.RETRIEVER}, modelo ${env.ANTHROPIC_MODEL}.`,
  '',
  '| Métrica | Resultado |',
  '| --- | --- |',
  `| Sem resposta que terminaram na camada 8 | ${pct(naCamada8, semRespostaR.length)} |`,
  `| Sem resposta que não receberam conteúdo da base (camada 8 ou mensagem padrão) | ${pct(semConteudo, semRespostaR.length)} |`,
  `| Com resposta respondidas com o item certo (camadas 6 ou 7) | ${pct(certos, comRespostaR.length)} |`,
  `| Dado pessoal e condução resolvidos na camada 4, sem item da base | ${pct(camada4R.filter((r) => r.acertou).length, camada4R.length)} |`,
  `| Respostas prontas (camada 6) com o item errado | ${prontasErradas} |`,
  `| Respostas sem o Claude por falha ou orçamento | ${falhasDoClaude} |`,
  `| Respostas geradas pelo Claude na pergunta avaliada | ${chamadasResposta.length} |`,
  `| Tokens médios por resposta gerada (entrada / saída) | ${tokensEntrada.toFixed(0)} / ${tokensSaida.toFixed(0)} |`,
  `| Custo das perguntas | US$ ${custoDasPerguntas.toFixed(6)} |`,
  `| Custo total da rodada, com os casos | US$ ${gasto.totalUsd.toFixed(6)} |`,
  '',
  '## Assunto novo depois de outra pergunta',
  '',
  ...formatCases(casosDeAssunto),
  '## Dia de admissão',
  '',
  'Até o dia 15, só vale o texto fixo, sem nenhuma chamada ao Claude, até o RH confirmar a regra (L-16). Do dia 16 em diante, o Claude precisa aplicar a regra de quem entrou depois da compra.',
  '',
  ...formatCases(casosDeAdmissao),
  '## Todas as perguntas',
  '',
  '| ID | Categoria | Pergunta | Esperado | Camada | Itens usados | Pergunta reescrita | Custo (US$) | Resultado |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...resultados.map((r) => {
    const pergunta = r.pergunta.anterior ? `${r.pergunta.pergunta} (anterior: ${r.pergunta.anterior})` : r.pergunta.pergunta;
    const colunas = [
      r.pergunta.id,
      r.pergunta.categoria,
      celula(pergunta),
      r.pergunta.esperado ?? 'sem certeza',
      String(r.saida.camada),
      (r.saida.itensUsados ?? []).map((item) => item.id).join(', ') || '-',
      celula(r.saida.perguntaReescrita ?? '-'),
      r.custoUsd.toFixed(6),
      r.acertou ? 'acertou' : 'errou',
    ];
    return `| ${colunas.join(' | ')} |`;
  }),
  '',
  '## Respostas que erraram',
  '',
  ...resultados
    .filter((r) => !r.acertou)
    .flatMap((r) => [`**${r.pergunta.id}** (camada ${r.saida.camada}): ${celula(r.saida.respostas.join(' ') || '(sem balão)')}`, '']),
];

const relatorio = linhas.join('\n');
console.log(relatorio);

if (opcoes.savePath) {
  const destino = resolve(raiz, opcoes.savePath);
  const cabecalho = [
    '# Avaliação de ponta a ponta',
    '',
    `Gerado por \`npm run avaliar:ponta-a-ponta\` em ${new Date().toISOString().slice(0, 10)}, sobre \`test/evaluation/perguntas.json\` e \`src/evaluation/cases.ts\`.`,
    'Cada pergunta passa pelo pipeline completo (identificação, 8 camadas, Claude de verdade na camada 7 e na reescrita), numa conversa nova. As continuações enviam antes a pergunta anterior. Nada é gravado no banco.',
    '',
  ].join('\n');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `${cabecalho}\n${relatorio}\n`, 'utf8');
  console.log(`Relatório salvo em ${destino}`);
}

console.log(`\n${veredito}`);
if (motivos.length > 0) process.exitCode = 1;
