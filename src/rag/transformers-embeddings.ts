import { pipeline } from '@huggingface/transformers';
import { Embeddings } from '@langchain/core/embeddings';
import { chunkArray } from '@langchain/core/utils/chunk_array';

// Lote, pooling e normalização mudam os vetores ou o consumo de memória: a busca está congelada, não alterar
const BATCH_SIZE = 512;
const EXTRACTION_OPTIONS = { pooling: 'mean', normalize: true } as const;

async function loadExtractor(model: string) {
  return pipeline('feature-extraction', model, {});
}

/** O modelo recebe uma linha só: cada quebra de linha vira um espaço */
const stripNewLines = (text: string) => text.replace(/\n/g, ' ');

/**
 * Embeddings com um modelo local do Transformers.js.
 * Substitui o HuggingFaceTransformersEmbeddings do @langchain/community, com o mesmo comportamento.
 */
export class TransformersEmbeddings extends Embeddings {
  private extractor?: ReturnType<typeof loadExtractor>;

  constructor(private readonly model: string) {
    super({});
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embedBatch([stripNewLines(text)]);
    return vector;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const batches = chunkArray(texts.map(stripNewLines), BATCH_SIZE);
    const vectors = await Promise.all(batches.map((batch) => this.embedBatch(batch)));
    return vectors.flat();
  }

  private async embedBatch(texts: string[]): Promise<number[][]> {
    const extractor = await this.getExtractor();
    // O caller do LangChain repete a chamada em caso de erro, como no adaptador anterior
    return this.caller.call(async () => (await extractor(texts, EXTRACTION_OPTIONS)).tolist());
  }

  /** Guarda a promessa, não o modelo: chamadas simultâneas esperam o mesmo carregamento */
  private getExtractor() {
    this.extractor ??= loadExtractor(this.model).catch((error: unknown) => {
      // Sem isto, a falha ficaria guardada e toda chamada seguinte falharia até reiniciar a API
      this.extractor = undefined;
      throw error;
    });
    return this.extractor;
  }
}
