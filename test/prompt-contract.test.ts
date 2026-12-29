import { describe, expect, it } from 'vitest';
import { findEmployee } from '../src/data/loader.js';
import type { RegisteredEmployee } from '../src/domain/types.js';
import { INTERNAL_TOPICS } from '../src/pipeline/conversation.js';
import { answerToolSchema } from '../src/pipeline/claude-generator.js';
import { PROMPT_SISTEMA } from '../src/pipeline/system-prompt.js';
import { montarGeradorFalso } from './helpers/fake-chat.js';

// Rede de segurança da migração para inglês: o prompt de sistema (em português) precisa citar os nomes que o esquema usa.
// O Claude só devolve a saída certa se o prompt chamar a ferramenta, os campos e os temas internos pelos mesmos nomes.
// Os nomes vêm do código: a ferramenta, da chamada ao withStructuredOutput; os campos, de answerToolSchema; os temas, de INTERNAL_TOPICS.
// Limite conhecido: enquanto os campos "resposta" e "tema" estiverem em português, eles aparecem no prompt como palavras comuns,
// e o teste aceita a palavra inteira. A proteção vale de verdade quando virarem "answer" e "topic" (docs/glossario.md).
// Casos cobertos:
// - o prompt cita o nome da ferramenta da saída estruturada
// - o prompt cita cada campo da saída
// - o prompt cita, entre aspas, cada tema interno (condução, fora de escopo, dado pessoal)
// - o prompt proíbe citar a base e escrever só "vale", sem dizer qual

/** Palavra inteira: não vale como pedaço de outra palavra nem de um nome com hífen */
function citesWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_-])${escaped}($|[^\\p{L}\\p{N}_-])`, 'u').test(text);
}

/** Nome da ferramenta que o gerador passa ao withStructuredOutput */
async function toolName(): Promise<string> {
  const { gerador, estruturados } = montarGeradorFalso();
  await gerador.generate('qual o valor do vale?', findEmployee('bruno') as RegisteredEmployee, [], []);
  const [config] = estruturados as { name?: string }[];
  return config?.name ?? '';
}

describe('o prompt de sistema cita os nomes do esquema da saída', () => {
  it('nome da ferramenta', async () => {
    const name = await toolName();
    expect(name).not.toBe('');
    expect(citesWord(PROMPT_SISTEMA, name)).toBe(true);
  });

  it.each(Object.keys(answerToolSchema.shape))('campo "%s"', (field) => {
    expect(citesWord(PROMPT_SISTEMA, field)).toBe(true);
  });

  it.each([...INTERNAL_TOPICS])('tema interno "%s", entre aspas', (topic) => {
    expect(PROMPT_SISTEMA).toContain(`"${topic}"`);
  });

  it('proíbe citar a base e escrever só "vale"', () => {
    expect(PROMPT_SISTEMA).toContain('nunca cite "base", "base de conhecimento", "trechos" ou "o que tenho aqui"');
    expect(PROMPT_SISTEMA).toContain('diga só que ainda não tem essa informação');
    expect(PROMPT_SISTEMA).toContain('Escreva sempre "vale alimentação", "vale refeição" ou "vale transporte", nunca só "vale"');
  });

  it('citesWord não aceita pedaço de palavra', () => {
    expect(citesWord('use a ferramenta "responder"', 'responder')).toBe(true);
    expect(citesWord('responda com cuidado', 'resposta')).toBe(false);
    expect(citesWord('tema "fora-de-escopo"', 'escopo')).toBe(false);
  });
});
