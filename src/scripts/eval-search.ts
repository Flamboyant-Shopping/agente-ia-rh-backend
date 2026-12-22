// Avaliação da busca: npm run avaliar:busca [-- --salvar arquivo.md] [--categoria continuacao] [--reescrita]
// Com --reescrita (precisa de ANTHROPIC_API_KEY), compara a concatenação com a reescrita da pergunta pelo Claude.
// Roda o buscador de RETRIEVER (tfidf ou embeddings, com o filtro de perfil) sobre test/evaluation/perguntas.json e
// mede hit@1, hit@3 e, nas perguntas sem resposta na base, se a melhor similaridade ficou abaixo do limiar de geração.
// Com RETRIEVER=embeddings, roda também o TF-IDF e compara os dois lado a lado. Sem rede (fora o download do modelo) e sem Claude.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEmployee, knowledgeItems } from '../data/loader.js';
import { env } from '../env.js';
import { createGenerator, type AnswerGenerator } from '../pipeline/generator.js';
import { passesApproved, passesGenerated } from '../pipeline/search.js';
import {
  FOLLOW_UP,
  isUncoveredSubject,
  isSpecificCase,
  isCompoundQuestion,
  mentionsTopic,
} from '../pipeline/conversation.js';
import { normalizeText } from '../pipeline/normalize.js';
import { createRetriever, type Retriever, type SearchResult } from '../rag/retriever.js';
import { needsRewrite, rewriteQuestion } from '../rag/rewrite.js';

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
  /** Pergunta reescrita pelo Claude (modo --reescrita) */
  reescrita?: string;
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
  custoUsd: number;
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
const comReescrita = process.argv.includes('--reescrita');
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

/** Mesmas decisões da esteira: no híbrido, as marcações do buscador; nos outros, o score contra os limiares */
const comoItem = (r?: SearchResult) => r && { ...r, similarity: r.score };
const relevante = (buscador: Retriever, r?: SearchResult) => passesGenerated(comoItem(r), buscador.thresholds);
const aprovado = (buscador: Retriever, r?: SearchResult) => passesApproved(comoItem(r), buscador.thresholds);

interface Busca {
  top: SearchResult[];
  usouAnterior: boolean;
  reescrita?: string;
  custoUsd?: number;
}

/**
 * Mesma regra do pipeline: em continuações, com gerador (Claude), a busca usa a pergunta reescrita;
 * sem ele, com similaridade baixa, tenta de novo juntando a pergunta anterior.
 */
async function buscar(buscador: Retriever, { pergunta, anterior, perfilId }: Pergunta, gerador?: AnswerGenerator): Promise<Busca> {
  const perfil = findEmployee(perfilId);
  if (!perfil) throw new Error(`Perfil "${perfilId}" não existe`);
  const direto = await buscador.search(pergunta, perfil, 3);
  // Reescrita descartada (abaixo do limiar) continua no relatório e no custo
  let descartada: { reescrita?: string; custoUsd?: number } = {};
  if (gerador && anterior && needsRewrite(normalizeText(pergunta), relevante(buscador, direto[0]))) {
    // A troca anterior simula a camada 6: a resposta aprovada do item mais parecido com a pergunta anterior
    const [doAnterior] = await buscador.search(anterior, perfil, 1);
    const historico = [{ question: anterior, replies: [doAnterior?.item.respostaAprovada ?? ''] }];
    const reescrita = await rewriteQuestion(gerador, pergunta, historico);
    if (reescrita?.question) {
      const top = await buscador.search(reescrita.question, perfil, 3);
      // Como no pipeline: reescrita que não passa do limiar de geração não substitui a busca
      if (relevante(buscador, top[0])) {
        return { top, usouAnterior: true, reescrita: reescrita.question, custoUsd: reescrita.costUsd };
      }
      descartada = {
        reescrita: `${reescrita.question} (descartada: ${fmt(top[0]?.score ?? 0)})`,
        custoUsd: reescrita.costUsd,
      };
    }
  }
  if (relevante(buscador, direto[0]) || !anterior) return { top: direto, usouAnterior: false, ...descartada };
  const juntando = await buscador.search(`${anterior} ${pergunta}`, perfil, 3);
  if (!relevante(buscador, juntando[0])) return { top: direto, usouAnterior: false, ...descartada };
  return { top: juntando, usouAnterior: true, ...descartada };
}

async function avaliar(buscador: Retriever, rotulo: string = buscador.name, gerador?: AnswerGenerator): Promise<Avaliacao> {
  const resultados: Resultado[] = [];
  let custoUsd = 0;
  for (const pergunta of perguntas) {
    if (pergunta.esperado && !knowledgeItems.some((item) => item.id === pergunta.esperado)) {
      throw new Error(`${pergunta.id}: item "${pergunta.esperado}" não existe no base.json`);
    }
    const { top, usouAnterior, reescrita, custoUsd: custoBusca = 0 } = await buscar(buscador, pergunta, gerador);
    custoUsd += custoBusca;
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
      reescrita,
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
    custoUsd,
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

const principal = await createRetriever(env.RETRIEVER);
const linhas: string[] = [];
let avaliacaoPrincipal: Avaliacao;
const primeiroLugar = (r: Resultado) => (r.top[0] ? `${r.top[0].item.id} (${fmt(r.top[0].score)})` : '-');

if (comReescrita) {
  const gerador = createGenerator();
  if (gerador.mode !== 'claude') throw new Error('--reescrita precisa de ANTHROPIC_API_KEY no .env');
  const concatenacao = await avaliar(principal, 'concatenação');
  avaliacaoPrincipal = await avaliar(principal, 'reescrita (Claude)', gerador);
  const filtro = categoriaFiltro ? ` (categoria ${categoriaFiltro})` : '';
  linhas.push(
    `Perguntas: ${perguntas.length}${filtro}. Busca: ${principal.name}. Custo das reescritas: US$ ${avaliacaoPrincipal.custoUsd.toFixed(6)}.`,
    '',
  );
  linhas.push(...comparacao(concatenacao, avaliacaoPrincipal));
  linhas.push('### Perguntas reescritas', '');
  linhas.push('| ID | Mensagem | Anterior | Pergunta reescrita | 1º lugar | Resultado |', '| --- | --- | --- | --- | --- | --- |');
  for (const r of avaliacaoPrincipal.resultados) {
    const colunas = [
      r.pergunta.id,
      celula(r.pergunta.pergunta),
      celula(r.pergunta.anterior ?? '-'),
      celula(r.reescrita ?? '(não reescrita)'),
      primeiroLugar(r),
      r.acertou ? 'acertou' : 'errou',
    ];
    linhas.push(`| ${colunas.join(' | ')} |`);
  }
  linhas.push('');
} else {
  avaliacaoPrincipal = await avaliar(principal);
  linhas.push(
    `Perguntas: ${perguntas.length} (${avaliacaoPrincipal.comResposta.length} com resposta na base, ${avaliacaoPrincipal.semResposta.length} sem resposta). ` +
      `Fora desta avaliação: ${tratadasAntes} de dado pessoal, condução ou lista de benefícios, que a esteira resolve sem a busca (ver avaliar:ponta-a-ponta).`,
    '',
  );
}

if (!comReescrita && principal.name !== 'tfidf') {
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
  const descricao = comReescrita
    ? `Nas continuações, a busca (${principal.name}) usa a pergunta reescrita pelo Claude (\`${env.ANTHROPIC_MODEL}\`, LangChain), comparada com a concatenação da pergunta anterior`
    : principal.name === 'tfidf'
      ? 'A busca é a TF-IDF com cosseno (`src/pipeline/search.ts`), com a nova tentativa juntando a pergunta anterior'
      : principal.name === 'hibrido'
        ? `A busca é a híbrida (TF-IDF + embeddings \`${env.EMBEDDINGS_MODELO}\` por Reciprocal Rank Fusion), comparada com os dois modos`
        : `A busca é por embeddings (\`${env.EMBEDDINGS_MODELO}\`, LangChain \`MemoryVectorStore\`), comparada com a TF-IDF`;
  const titulo = comReescrita
    ? 'reescrita da pergunta'
    : { tfidf: 'linha de base (TF-IDF)', embeddings: 'embeddings', hibrido: 'híbrida' }[principal.name];
  const opcoes = [`RETRIEVER=${principal.name}`, ...(comReescrita ? ['--reescrita'] : []), ...(categoriaFiltro ? [`--categoria ${categoriaFiltro}`] : [])];
  const cabecalho = [
    `# Avaliação da busca · ${titulo}`,
    '',
    `Gerado por \`npm run avaliar:busca\` (${opcoes.join(', ')}) em ${new Date().toISOString().slice(0, 10)}, sobre \`test/evaluation/perguntas.json\`.`,
    `${descricao}, com o filtro de perfil, como no pipeline.${comReescrita ? '' : ' Sem Claude.'}`,
    '',
  ].join('\n');
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `${cabecalho}\n${relatorio}\n`, 'utf8');
  console.log(`\nRelatório salvo em ${destino}`);
}
