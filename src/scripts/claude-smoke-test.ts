// Teste manual com o Claude de verdade: npm run teste:claude (gasta alguns décimos de centavo de dólar)
import { findEmployee } from '../data/loader.js';
import type { RegisteredEmployee } from '../domain/types.js';
import { env } from '../env.js';
import { processMessage } from '../pipeline/pipeline.js';

const PERGUNTAS: { perfilId: string; mensagem: string }[] = [
  { perfilId: 'bruno', mensagem: 'se eu trabalhar só 12 dias, recebo o vale inteiro?' },
  { perfilId: 'bruno', mensagem: 'meu cartão ticket sumiu, o que eu faço e quanto custa?' },
  { perfilId: 'bruno', mensagem: 'se eu tirar férias continuo recebendo o ticket ou perco?' },
  { perfilId: 'carla', mensagem: 'meu convênio médico é apartamento ou enfermaria e quanto desconta?' },
  { perfilId: 'carla', mensagem: 'consigo usar o vale no restaurante perto da obra?' },
];

if (!env.ANTHROPIC_API_KEY) {
  console.error('Defina ANTHROPIC_API_KEY no .env para rodar este teste.');
  process.exit(1);
}

const sessoes = new Map<string, string>();

async function sessaoIdentificada(perfilId: string): Promise<string> {
  const existente = sessoes.get(perfilId);
  if (existente) return existente;
  const perfil = findEmployee(perfilId) as RegisteredEmployee;
  const { sessaoId } = await processMessage({ perfilId, mensagem: 'oi' });
  const { nascimento, digitosCpf } = perfil.confirmacao;
  await processMessage({ perfilId, mensagem: `${nascimento}, ${digitosCpf}`, sessaoId });
  sessoes.set(perfilId, sessaoId);
  return sessaoId;
}

let total = 0;
console.log(`Modelo: ${env.ANTHROPIC_MODEL}\n`);

for (const { perfilId, mensagem } of PERGUNTAS) {
  const sessaoId = await sessaoIdentificada(perfilId);
  const saida = await processMessage({ perfilId, mensagem, sessaoId });
  total += saida.custo.llmUsd;

  const { llm } = saida;
  console.log(`[${perfilId}] ${mensagem}`);
  console.log(saida.respostas.join('\n---\n'));
  console.log(
    `camada ${saida.camada} | confiança ${saida.confianca?.toFixed(2) ?? '-'} | modo ${llm.modo}` +
      ` | tokens entrada ${llm.tokensEntrada ?? 0}, saída ${llm.tokensSaida ?? 0},` +
      ` cache leitura ${llm.tokensCacheLeitura ?? 0}, cache escrita ${llm.tokensCacheEscrita ?? 0}` +
      ` | custo US$ ${saida.custo.llmUsd.toFixed(6)}\n`,
  );
}

console.log(`Total: US$ ${total.toFixed(6)}`);
