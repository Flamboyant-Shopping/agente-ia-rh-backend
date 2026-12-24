// Avaliação da busca: npm run avaliar:busca [-- --salvar arquivo.md] [--categoria continuacao]
// Nunca usa o Claude nem o banco. Mede hit@1, hit@3 e, nas perguntas sem resposta na base, se a melhor similaridade
// ficou abaixo do limiar de geração, sobre test/evaluation/perguntas.json e com o filtro de perfil.
// Na busca híbrida (o padrão) com o conjunto inteiro, sai com código 1 se um limite de search-limits.ts for descumprido.
// RETRIEVER=tfidf ou embeddings, definida no terminal, serve só para comparar. A do .env não vale aqui.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoDatabase, isolateEnvironment } from '../evaluation/isolation.js';
import type { EvaluationCase } from '../evaluation/cases.js';
import type { ChatOutput } from '../pipeline/pipeline.js';
import type { Retriever, SearchResult } from '../rag/retriever.js';

// Antes dos imports que leem o .env: sem a chave, a esteira só tem o gerador roteirizado
isolateEnvironment(process.env, { ANTHROPIC_API_KEY: '' });

const { env } = await import('../env.js');
assertNoDatabase(env);
if (env.ANTHROPIC_API_KEY) throw new Error('A avaliação da busca não pode rodar com a chave do Claude.');
const { findEmployee, knowledgeItems } = await import('../data/loader.js');
const {
  checkEarlyAdmission,
  checkNotAdmission,
  checkUnrelatedQuestion,
  EARLY_ADMISSION_CASES,
  formatCases,
  isBlocking,
  NOT_ADMISSION_CASES,
  reportCase,
  UNRELATED_QUESTION_CASES,
} = await import('../evaluation/cases.js');
const { checkSearchLimits } = await import('../evaluation/search-limits.js');
const { passesApproved, passesGenerated } = await import('../pipeline/search.js');
const { FOLLOW_UP, isFollowUp, isUncoveredSubject, isSpecificCase, isCompoundQuestion, mentionsTopic } = await import(
  '../pipeline/conversation.js'
);
const { clearEmployeeControl } = await import('../pipeline/employee-control.js');
const { normalizeText } = await import('../pipeline/normalize.js');
const { processMessage, setRetriever } = await import('../pipeline/pipeline.js');
const { createRetriever } = await import('../rag/retriever.js');

interface Pergunta {
  id: string;
  categoria: string;
  perfilId: string;
  pergunta: string;
  /** Pergunta anterior do colaborador, nas continuações */
  anterior?: string;
  /** Id do item esperado, ou null quando o certo é "sem certeza" */
  esperado: string | null;
}

interface Resultado {
  pergunta: Pergunta;
  top: SearchResult[];
  usouAnterior: boolean;
  hit1: boolean;
  hit3: boolean;
  /** A melhor similaridade ficou abaixo do limiar de geração (a esteira manda para a camada 8) */
  abaixoDoLimiar: boolean;
  /** A camada 6 responderia com a resposta aprovada do 1º lugar */
  respostaPronta: boolean;
  /** O item certo está entre os 3 primeiros marcados como relevantes */
  enviado: boolean;
  acertou: boolean;
}

interface Avaliacao {
  buscador: Retriever;
  rotulo: string;
  resultados: Resultado[];
  comResposta: Resultado[];
  semResposta: Resultado[];
  hit1: number;
  hit3: number;
  utilizaveis: number;
  /** O item certo está entre os 3 primeiros que passam do limiar (os que a camada 7 recebe) */
  enviados: number;
  abaixo: number;
  prontasCertas: number;
  prontasErradas: number;
}

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argumento = (nome: string) => {
  const indice = process.argv.indexOf(nome);
  return indice === -1 ? undefined : process.argv[indice + 1];
};
const categoriaFiltro = argumento('--categoria');
if (process.argv.includes('--reescrita')) {
  throw new Error('--reescrita saiu desta avaliação, que não usa o Claude. As perguntas reescritas estão no relatório de avaliar:ponta-a-ponta.');
}
/** Esperados que a camada 4 resolve antes da busca: ficam fora desta avaliação (ver avaliar:ponta-a-ponta) */
const TRATADAS_ANTES_DA_BUSCA = new Set(['dado-pessoal', 'conducao']);
const todasAsPerguntas = (JSON.parse(readFileSync(resolve(raiz, 'test/evaluation/perguntas.json'), 'utf8')) as Pergunta[]).filter(
  (p) => !categoriaFiltro || p.categoria === categoriaFiltro,
);
/** Categorias que a esteira resolve sem busca (a lista de benefícios usa um item por tema do perfil) */
const RESOLVIDAS_SEM_BUSCA = new Set(['lista-beneficios']);
const perguntas = todasAsPerguntas.filter(
  (p) => !TRATADAS_ANTES_DA_BUSCA.has(p.esperado ?? '') && !RESOLVIDAS_SEM_BUSCA.has(p.categoria),
);
const tratadasAntes = todasAsPerguntas.length - perguntas.length;
if (perguntas.length === 0) throw new Error(`Nenhuma pergunta da categoria "${categoriaFiltro}" passa pela busca.`);

/** Mesmas decisões da esteira: no híbrido, as marcações do buscador; nos outros, o score contra os limiares */
const comoItem = (r?: SearchResult) => r && { ...r, similarity: r.score };
const relevante = (buscador: Retriever, r?: SearchResult) => passesGenerated(comoItem(r), buscador.thresholds);
const aprovado = (buscador: Retriever, r?: SearchResult) => passesApproved(comoItem(r), buscador.thresholds);

interface Busca {
  top: SearchResult[];
  usouAnterior: boolean;
}

/** Mesma regra do pipeline sem o Claude: continuação com similaridade baixa tenta de novo juntando a pergunta anterior */
async function buscar(buscador: Retriever, { pergunta, anterior, perfilId }: Pergunta): Promise<Busca> {
  const perfil = findEmployee(perfilId);
  if (!perfil) throw new Error(`Perfil "${perfilId}" não existe`);
  const direto = await buscador.search(pergunta, perfil, 3);
  if (relevante(buscador, direto[0]) || !anterior || !isFollowUp(pergunta, false)) return { top: direto, usouAnterior: false };
  const juntando = await buscador.search(`${anterior} ${pergunta}`, perfil, 3);
  if (!relevante(buscador, juntando[0])) return { top: direto, usouAnterior: false };
  return { top: juntando, usouAnterior: true };
}

async function avaliar(buscador: Retriever, rotulo: string = buscador.name): Promise<Avaliacao> {
  const resultados: Resultado[] = [];
  for (const pergunta of perguntas) {
    if (pergunta.esperado && !knowledgeItems.some((item) => item.id === pergunta.esperado)) {
      throw new Error(`${pergunta.id}: item "${pergunta.esperado}" não existe no base.json`);
    }
    const { top, usouAnterior } = await buscar(buscador, pergunta);
    const ids = top.map(({ item }) => item.id);
    const hit1 = pergunta.esperado !== null && ids[0] === pergunta.esperado;
    const hit3 = pergunta.esperado !== null && ids.includes(pergunta.esperado);
    const abaixoDoLimiar = !relevante(buscador, top[0]);
    // Mesmas regras da camada 6: sem resposta pronta para caso específico, continuação, busca com a pergunta anterior,
    // pergunta composta (2 temas ou conta) e assunto de Pessoas sem conteúdo na base
    const texto = normalizeText(pergunta.pergunta);
    const respostaPronta =
      aprovado(buscador, top[0]) &&
      !usouAnterior &&
      !isSpecificCase(texto) &&
      !FOLLOW_UP.test(texto) &&
      !isCompoundQuestion(texto) &&
      !isUncoveredSubject(texto) &&
      mentionsTopic(texto, top[0]?.item.tema);
    const enviado = top.some((r) => r.item.id === pergunta.esperado && relevante(buscador, r));
    resultados.push({
      pergunta,
      top,
      usouAnterior,
      hit1,
      hit3,
      abaixoDoLimiar,
      respostaPronta,
      enviado,
      acertou: pergunta.esperado === null ? abaixoDoLimiar : hit1,
    });
  }
  const comResposta = resultados.filter((r) => r.pergunta.esperado !== null);
  const semResposta = resultados.filter((r) => r.pergunta.esperado === null);
  return {
    buscador,
    rotulo,
    resultados,
    comResposta,
    semResposta,
    hit1: comResposta.filter((r) => r.hit1).length,
    hit3: comResposta.filter((r) => r.hit3).length,
    // Com resposta na base, a busca também precisa passar do limiar para a esteira usar o item
    utilizaveis: comResposta.filter((r) => r.hit1 && !r.abaixoDoLimiar).length,
    enviados: comResposta.filter((r) => r.enviado).length,
    abaixo: semResposta.filter((r) => r.abaixoDoLimiar).length,
    // Resposta aprovada na camada 6: certa quando é o item esperado; errada é o pior caso (resposta pronta de outro assunto)
    prontasCertas: resultados.filter((r) => r.respostaPronta && r.hit1).length,
    prontasErradas: resultados.filter((r) => r.respostaPronta && !r.hit1).length,
  };
}

const pct = (parte: number, total: number) => (total === 0 ? '-' : `${((parte / total) * 100).toFixed(1)}%`);
const fmt = (n: number) => n.toFixed(2);
const fracao = (parte: number, total: number) => `${parte}/${total} (${pct(parte, total)})`;
const celula = (texto: string) => texto.replace(/\|/g, '\\|');

function metricas(a: Avaliacao): [string, string][] {
  return [
    ['hit@1 (com resposta)', fracao(a.hit1, a.comResposta.length)],
    ['hit@3 (com resposta)', fracao(a.hit3, a.comResposta.length)],
    ['hit@1 e acima do limiar de geração (item chega à esteira)', fracao(a.utilizaveis, a.comResposta.length)],
    ['Item certo entre os trechos enviados (camada 7 recebe)', fracao(a.enviados, a.comResposta.length)],
    ['Sem resposta abaixo do limiar de geração', fracao(a.abaixo, a.semResposta.length)],
    ['Resposta aprovada (camada 6) com o item certo', String(a.prontasCertas)],
    ['Resposta aprovada (camada 6) com o item errado', String(a.prontasErradas)],
  ];
}

const categorias = [...new Set(perguntas.map((p) => p.categoria))];

function taxaCategoria(a: Avaliacao, categoria: string) {
  const grupo = a.resultados.filter((r) => r.pergunta.categoria === categoria);
  return { total: grupo.length, acertos: grupo.filter((r) => r.acertou).length };
}

/** Faixa de similaridade do 1º lugar: ajuda a escolher os limiares pelo conjunto, não por pergunta */
function distribuicao(a: Avaliacao): string[] {
  const faixa = (valores: number[]) => {
    if (valores.length === 0) return '-';
    const ordenados = [...valores].sort((x, y) => x - y);
    const mediana = ordenados[Math.floor(ordenados.length / 2)];
    return `${fmt(ordenados[0])} / ${fmt(mediana)} / ${fmt(ordenados.at(-1)!)}`;
  };
  const melhor = (r: Resultado) => r.top[0]?.score ?? 0;
  return [
    '| Grupo | Perguntas | 1º lugar: mínimo / mediana / máximo |',
    '| --- | --- | --- |',
    `| Com resposta, acerto no 1º lugar | ${a.comResposta.filter((r) => r.hit1).length} | ${faixa(a.comResposta.filter((r) => r.hit1).map(melhor))} |`,
    `| Com resposta, erro no 1º lugar | ${a.comResposta.filter((r) => !r.hit1).length} | ${faixa(a.comResposta.filter((r) => !r.hit1).map(melhor))} |`,
    `| Sem resposta na base | ${a.semResposta.length} | ${faixa(a.semResposta.map(melhor))} |`,
  ];
}

function detalhes(a: Avaliacao): string[] {
  const linhas: string[] = [];
  const { approved, generated } = a.buscador.thresholds;
  linhas.push(
    a.buscador.name === 'hibrido'
      ? `Decisões: camada 6 com TF-IDF ≥ ${env.LIMIAR_APROVADA} e o mesmo 1º lugar nos embeddings, fora caso específico e continuação; camada 8 só com TF-IDF < ${env.LIMIAR_GERADA} e embeddings < ${env.LIMIAR_GERADA_EMB}. Score: RRF normalizado (k=60).`
      : `Limiares: aprovada ${approved}, geração ${generated}.`,
    '',
  );
  linhas.push('| Métrica | Resultado |', '| --- | --- |', ...metricas(a).map(([m, v]) => `| ${m} | ${v} |`), '');

  linhas.push('### Por categoria', '', '| Categoria | Perguntas | Acertos | Taxa |', '| --- | --- | --- | --- |');
  for (const categoria of categorias) {
    const { total, acertos } = taxaCategoria(a, categoria);
    linhas.push(`| ${categoria} | ${total} | ${acertos} | ${pct(acertos, total)} |`);
  }
  linhas.push('', 'Acerto: hit@1 nas perguntas com resposta; melhor similaridade abaixo do limiar de geração nas sem resposta.', '');

  linhas.push('### Similaridade do 1º lugar', '', ...distribuicao(a), '');

  const erros = a.resultados.filter((r) => !r.acertou);
  linhas.push(`### Perguntas que erraram (${erros.length})`, '');
  linhas.push('| ID | Categoria | Perfil | Pergunta | Esperado | 1º lugar (similaridade) | 2º e 3º | hit@3 |');
  linhas.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of erros) {
    const [primeiro, ...resto] = r.top;
    const pergunta = r.pergunta.anterior ? `${r.pergunta.pergunta} (anterior: ${r.pergunta.anterior})` : r.pergunta.pergunta;
    const colunas = [
      r.pergunta.id,
      r.pergunta.categoria,
      r.pergunta.perfilId,
      celula(pergunta),
      r.pergunta.esperado ?? 'sem certeza',
      primeiro ? `${primeiro.item.id} (${fmt(primeiro.score)})` : '-',
      resto.map(({ item, score }) => `${item.id} (${fmt(score)})`).join(', ') || '-',
      r.pergunta.esperado === null ? 'n/a' : r.hit3 ? 'sim' : 'não',
    ];
    linhas.push(`| ${colunas.join(' | ')} |`);
  }
  linhas.push('');

  linhas.push('### Todas as perguntas', '', '| ID | Esperado | 1º lugar | Similaridade | Usou anterior | Resultado |', '| --- | --- | --- | --- | --- | --- |');
  for (const r of a.resultados) {
    const primeiro = r.top[0];
    linhas.push(
      `| ${r.pergunta.id} | ${r.pergunta.esperado ?? 'sem certeza'} | ${primeiro?.item.id ?? '-'} | ${fmt(primeiro?.score ?? 0)} | ${r.usouAnterior ? 'sim' : 'não'} | ${r.acertou ? 'acertou' : 'errou'} |`,
    );
  }
  return linhas;
}

function comparacao(base: Avaliacao, nova: Avaliacao): string[] {
  const linhas = ['## Comparação lado a lado', '', `| Métrica | ${base.rotulo} | ${nova.rotulo} |`, '| --- | --- | --- |'];
  const [mb, mn] = [metricas(base), metricas(nova)];
  mb.forEach(([nome, valor], i) => linhas.push(`| ${nome} | ${valor} | ${mn[i][1]} |`));
  linhas.push('', `| Categoria | ${base.rotulo} | ${nova.rotulo} |`, '| --- | --- | --- |');
  for (const categoria of categorias) {
    const [b, n] = [taxaCategoria(base, categoria), taxaCategoria(nova, categoria)];
    linhas.push(`| ${categoria} | ${b.acertos}/${b.total} | ${n.acertos}/${n.total} |`);
  }
  linhas.push('', `| ID | Esperado | 1º lugar ${base.rotulo} | 1º lugar ${nova.rotulo} | Mudou |`, '| --- | --- | --- | --- | --- |');
  base.resultados.forEach((rb, i) => {
    const rn = nova.resultados[i];
    if (rb.acertou === rn.acertou) return;
    const primeiro = (r: Resultado) => (r.top[0] ? `${r.top[0].item.id} (${fmt(r.top[0].score)})` : '-');
    linhas.push(
      `| ${rb.pergunta.id} | ${rb.pergunta.esperado ?? 'sem certeza'} | ${primeiro(rb)} | ${primeiro(rn)} | ${rn.acertou ? 'passou a acertar' : 'passou a errar'} |`,
    );
  });
  linhas.push('');
  return linhas;
}

/** Casos vistos no servidor, pela esteira de verdade com o gerador roteirizado: conferem a regra real, não a cópia de buscar() */
async function avaliarCasos(buscador: Retriever, casos: EvaluationCase[], conferir: (saida: ChatOutput) => string[]) {
  setRetriever(buscador);
  const relatorios = [];
  for (const caso of casos) {
    clearEmployeeControl();
    const perfil = findEmployee(caso.employeeId);
    if (!perfil?.cadastrado) throw new Error(`${caso.id}: perfil "${caso.employeeId}" não é cadastrado`);
    const { sessaoId } = await processMessage({ perfilId: perfil.id, mensagem: 'oi' });
    const enviar = (mensagem: string) => processMessage({ perfilId: perfil.id, mensagem, sessaoId });
    await enviar(`${perfil.confirmacao.nascimento}, ${perfil.confirmacao.digitosCpf}`);
    if (caso.previous) await enviar(caso.previous);
    const saida = await enviar(caso.question);
    relatorios.push(reportCase(caso, [{ layer: saida.camada, reply: saida.respostas.join(' '), problems: conferir(saida) }]));
  }
  return relatorios;
}

const principal = await createRetriever(env.RETRIEVER);
const linhas: string[] = [];
const avaliacaoPrincipal = await avaliar(principal);

// Os limites valem para a busca híbrida com o conjunto inteiro; fora disso, a rodada só compara
const confereLimites = principal.name === 'hibrido' && !categoriaFiltro;
const limites = confereLimites
  ? checkSearchLimits({
      withAnswer: avaliacaoPrincipal.comResposta.length,
      withoutAnswer: avaliacaoPrincipal.semResposta.length,
      firstHits: avaliacaoPrincipal.hit1,
      topThreeHits: avaliacaoPrincipal.hit3,
      sentToClaude: avaliacaoPrincipal.enviados,
      belowThreshold: avaliacaoPrincipal.abaixo,
      wrongApproved: avaliacaoPrincipal.prontasErradas,
    })
  : [];
const casosDeAssunto = confereLimites ? await avaliarCasos(principal, UNRELATED_QUESTION_CASES, checkUnrelatedQuestion) : [];
const casosDeAdmissao = confereLimites
  ? [
      ...(await avaliarCasos(principal, EARLY_ADMISSION_CASES, checkEarlyAdmission)),
      ...(await avaliarCasos(principal, NOT_ADMISSION_CASES, checkNotAdmission)),
    ]
  : [];
const reprovada = limites.some(({ passed }) => !passed) || [...casosDeAssunto, ...casosDeAdmissao].some(isBlocking);
const veredito = !confereLimites
  ? 'Só comparação: os limites valem para a busca híbrida com o conjunto inteiro.'
  : reprovada
    ? 'REPROVADA: veja os limites e os casos abaixo.'
    : 'APROVADA: todos os limites foram cumpridos.';

linhas.push(
  `**${veredito}**`,
  '',
  `Perguntas: ${perguntas.length} (${avaliacaoPrincipal.comResposta.length} com resposta na base, ${avaliacaoPrincipal.semResposta.length} sem resposta). ` +
    `Fora desta avaliação: ${tratadasAntes} de dado pessoal, condução ou lista de benefícios, que a esteira resolve sem a busca (ver avaliar:ponta-a-ponta).`,
  '',
);
if (confereLimites) {
  linhas.push('## Limites', '', '| Medida | Limite | Resultado | Situação |', '| --- | --- | --- | --- |');
  for (const { label, required, actual, passed } of limites) {
    linhas.push(`| ${label} | ${required} | ${actual} | ${passed ? 'cumprido' : 'DESCUMPRIDO'} |`);
  }
  linhas.push('', '## Assunto novo depois de outra pergunta', '', ...formatCases(casosDeAssunto));
  linhas.push('## Admissão até o dia 15 (texto fixo)', '', ...formatCases(casosDeAdmissao));
}

if (principal.name !== 'tfidf') {
  const tfidf = await avaliar(await createRetriever('tfidf'));
  linhas.push(...comparacao(tfidf, avaliacaoPrincipal));
  // No híbrido, compara também com os embeddings sozinhos (o mesmo índice)
  if (principal.name === 'hibrido') {
    const embeddings = await avaliar(await createRetriever('embeddings', { info: () => {} }));
    linhas.push('### Três modos', '', '| Métrica | tfidf | embeddings | hibrido |', '| --- | --- | --- | --- |');
    const [mt, me, mh] = [metricas(tfidf), metricas(embeddings), metricas(avaliacaoPrincipal)];
    mt.forEach(([nome, valor], i) => linhas.push(`| ${nome} | ${valor} | ${me[i][1]} | ${mh[i][1]} |`));
    linhas.push('', '| Categoria | tfidf | embeddings | hibrido |', '| --- | --- | --- | --- |');
    for (const categoria of categorias) {
      const [t, e, h] = [taxaCategoria(tfidf, categoria), taxaCategoria(embeddings, categoria), taxaCategoria(avaliacaoPrincipal, categoria)];
      linhas.push(`| ${categoria} | ${t.acertos}/${t.total} | ${e.acertos}/${e.total} | ${h.acertos}/${h.total} |`);
    }
    linhas.push('');
  }
}
linhas.push(`## Detalhes: ${avaliacaoPrincipal.rotulo}`, '', ...detalhes(avaliacaoPrincipal));

const relatorio = linhas.join('\n');
console.log(relatorio);

const indiceSalvar = process.argv.indexOf('--salvar');
if (indiceSalvar !== -1) {
  const destino = resolve(raiz, process.argv[indiceSalvar + 1] ?? `docs/avaliacao/busca-${principal.name}.md`);
  const descricao =
    principal.name === 'tfidf'
      ? 'A busca é a TF-IDF com cosseno (`src/pipeline/search.ts`), com a nova tentativa juntando a pergunta anterior'
      : principal.name === 'hibrido'
        ? `A busca é a híbrida (TF-IDF + embeddings \`${env.EMBEDDINGS_MODELO}\` por Reciprocal Rank Fusion), comparada com os dois modos`
        : `A busca é por embeddings (\`${env.EMBEDDINGS_MODELO}\`, LangChain \`MemoryVectorStore\`), comparada com a TF-IDF`;
  const titulo = { tfidf: 'linha de base (TF-IDF)', embeddings: 'embeddings', hibrido: 'híbrida' }[principal.name];
  const opcoes = [`RETRIEVER=${principal.name}`, ...(categoriaFiltro ? [`--categoria ${categoriaFiltro}`] : [])];
  const cabecalho = [
    `# Avaliação da busca · ${titulo}`,
    '',
    `Gerado por \`npm run avaliar:busca\` (${opcoes.join(', ')}) em ${new Date().toISOString().slice(0, 10)}, sobre \`test/evaluation/perguntas.json\`.`,
    `${descricao}, com o filtro de perfil, como no pipeline. Sem Claude e sem banco.`,
    '',
  ].join('\n');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `${cabecalho}\n${relatorio}\n`, 'utf8');
  console.log(`\nRelatório salvo em ${destino}`);
}

console.log(`\n${veredito}`);
if (reprovada) process.exitCode = 1;
