// Avaliação de ponta a ponta: npm run avaliar:ponta-a-ponta [-- --sim] [-- --salvar docs/avaliacao/ponta-a-ponta.md]
// Roda o pipeline completo (8 camadas, com o Claude de verdade) nas perguntas sem resposta de
// test/evaluation/perguntas.json e numa amostra fixa das perguntas com resposta. Exige ANTHROPIC_API_KEY.
// Mostra o custo estimado e pede confirmação antes de começar (--sim pula a confirmação).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

// Na avaliação, as perguntas saem em sequência: o limite por minuto do Claude não pode virar fallback
process.env.LLM_LIMITE_POR_MINUTO = '1000';

const { buildApp } = await import('../app.js');
const { MemoryStateStorage } = await import('../storage/memory-storage.js');
const { findEmployee } = await import('../data/loader.js');
const { env } = await import('../env.js');
const { clearEmployeeControl } = await import('../pipeline/employee-control.js');
const { dailyBudget } = await import('../pipeline/generator.js');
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
/** Por pergunta: até uma resposta gerada (~US$ 0,0006) e uma reescrita (~US$ 0,00005), com folga */
const CUSTO_MAXIMO_POR_PERGUNTA_USD = 0.001;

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

if (!env.ANTHROPIC_API_KEY) {
  console.error('Defina ANTHROPIC_API_KEY no .env: a avaliação de ponta a ponta usa o Claude de verdade.');
  process.exit(1);
}

const estimativa = perguntas.length * CUSTO_MAXIMO_POR_PERGUNTA_USD;
console.log(
  `Avaliação de ponta a ponta: ${perguntas.length} perguntas (${semResposta.length} sem resposta, ${amostra.length + doTesteManual.length} com resposta e ${daCamada4.length} de dado pessoal ou condução), ` +
    `RETRIEVER=${env.RETRIEVER}, modelo ${env.ANTHROPIC_MODEL}.`,
);
console.log(`Custo estimado: até US$ ${estimativa.toFixed(3)} (orçamento diário: US$ ${env.LLM_ORCAMENTO_DIARIO_USD}).`);
if (!process.argv.includes('--sim')) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const resposta = (await terminal.question('Continuar? [s/N] ')).trim().toLowerCase();
  terminal.close();
  if (resposta !== 's' && resposta !== 'sim') {
    console.log('Cancelado.');
    process.exit(0);
  }
}

// Estado em memória: a avaliação não mexe no arquivo do servidor (clearEmployeeControl apagaria os bloqueios dele)
// Buscador sem a queda para o TF-IDF: sem o modelo, a avaliação falha em vez de medir a busca errada
const buscador = await createRetriever(env.RETRIEVER, { info: () => {} });
const app = await buildApp({ logger: false, buscador, armazenamento: new MemoryStateStorage() });

async function enviar(perfilId: string, mensagem: string, sessaoId?: string): Promise<ChatOutput> {
  const resposta = await app.inject({ method: 'POST', url: '/api/chat', payload: { perfilId, mensagem, sessaoId } });
  return resposta.json() as ChatOutput;
}

interface Resultado {
  pergunta: Pergunta;
  saida: ChatOutput;
  custoUsd: number;
  acertou: boolean;
}

const resultados: Resultado[] = [];
for (const pergunta of perguntas) {
  // Cada pergunta numa conversa nova, identificada; o limite de mensagens por minuto não entra na avaliação
  clearEmployeeControl();
  const perfil = findEmployee(pergunta.perfilId);
  if (!perfil?.cadastrado) throw new Error(`${pergunta.id}: perfil "${pergunta.perfilId}" não é cadastrado`);
  const { sessaoId } = await enviar(perfil.id, 'oi');
  await enviar(perfil.id, `${perfil.confirmacao.nascimento}, ${perfil.confirmacao.digitosCpf}`, sessaoId);

  let custoUsd = 0;
  if (pergunta.anterior) custoUsd += (await enviar(perfil.id, pergunta.anterior, sessaoId)).custo.llmUsd;
  const saida = await enviar(perfil.id, pergunta.pergunta, sessaoId);
  custoUsd += saida.custo.llmUsd;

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
await app.close();
console.log('\n');

const celula = (texto: string) => texto.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const pct = (parte: number, total: number) => `${parte}/${total} (${((parte / total) * 100).toFixed(1)}%)`;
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
const custoTotal = resultados.reduce((total, r) => total + r.custoUsd, 0);
const foraDoClaude = resultados.filter((r) => r.saida.camada === 7 && r.saida.llm.modo !== 'claude').length;
// Tokens das respostas geradas pelo Claude na mensagem avaliada (input_tokens já inclui o cache)
const chamadasResposta = resultados.filter((r) => r.saida.llmUsada && r.saida.llm.modo === 'claude').map((r) => r.saida.llm);
const media = (valores: number[]) => (valores.length ? valores.reduce((a, b) => a + b, 0) / valores.length : 0);
const tokensEntrada = media(chamadasResposta.map((llm) => llm.tokensEntrada ?? 0));
const tokensSaida = media(chamadasResposta.map((llm) => llm.tokensSaida ?? 0));

const linhas = [
  '## Resumo',
  '',
  `Perguntas: ${resultados.length} (${semRespostaR.length} sem resposta, ${comRespostaR.length} com resposta, amostra fixa de 1 a cada ${passo.toFixed(2)} mais as do teste manual, e ${camada4R.length} de dado pessoal ou condução). RETRIEVER=${env.RETRIEVER}, modelo ${env.ANTHROPIC_MODEL}.`,
  '',
  '| Métrica | Resultado |',
  '| --- | --- |',
  `| Sem resposta que terminaram na camada 8 | ${pct(naCamada8, semRespostaR.length)} |`,
  `| Sem resposta que não receberam conteúdo da base (camada 8 ou mensagem padrão) | ${pct(semConteudo, semRespostaR.length)} |`,
  `| Com resposta respondidas com o item certo (camadas 6 ou 7) | ${pct(certos, comRespostaR.length)} |`,
  `| Dado pessoal e condução resolvidos na camada 4, sem item da base | ${pct(camada4R.filter((r) => r.acertou).length, camada4R.length)} |`,
  `| Respostas prontas (camada 6) com o item errado | ${prontasErradas} |`,
  `| Respostas da camada 7 fora do Claude (fallback ou orçamento) | ${foraDoClaude} |`,
  `| Respostas geradas pelo Claude na pergunta avaliada | ${chamadasResposta.length} |`,
  `| Tokens médios por resposta gerada (entrada / saída) | ${tokensEntrada.toFixed(0)} / ${tokensSaida.toFixed(0)} |`,
  `| Custo total da rodada | US$ ${custoTotal.toFixed(6)} |`,
  `| Custo médio por pergunta | US$ ${(custoTotal / resultados.length).toFixed(6)} |`,
  '',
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
console.log(`\nGasto do dia registrado no orçamento: US$ ${dailyBudget.spentTodayUsd().toFixed(6)}`);

const indiceSalvar = process.argv.indexOf('--salvar');
if (indiceSalvar !== -1) {
  const destino = resolve(raiz, process.argv[indiceSalvar + 1] ?? 'docs/avaliacao/ponta-a-ponta.md');
  const cabecalho = [
    '# Avaliação de ponta a ponta',
    '',
    `Gerado por \`npm run avaliar:ponta-a-ponta\` em ${new Date().toISOString().slice(0, 10)}, sobre \`test/evaluation/perguntas.json\`.`,
    'Cada pergunta passa pelo pipeline completo (identificação, 8 camadas, Claude de verdade na camada 7 e na reescrita), numa conversa nova. As continuações enviam antes a pergunta anterior.',
    '',
  ].join('\n');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `${cabecalho}\n${relatorio}\n`, 'utf8');
  console.log(`Relatório salvo em ${destino}`);
}
