import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { PublishedItem } from '../database/knowledge.js';
import { storedAudienceSchema } from './version-content.js';

// Última base válida lida do banco, para a API subir com ele fora do ar. Só tem o conteúdo da base, sem dados de
// colaborador. Os vetores não entram: o modelo gera de novo.

export interface LoadedCopy {
  items: PublishedItem[];
  /** Última vez em que o banco confirmou estes itens (com atraso de até COPY_REFRESH_MS, em knowledge-sync.ts) */
  savedAt: Date;
}

export interface KnowledgeCopy {
  save(items: readonly PublishedItem[]): Promise<void>;
  /** Falha se a cópia não existir ou não passar na conferência. Quem confere a idade é o KnowledgeSync */
  load(): Promise<LoadedCopy>;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const copySchema = z.object({
  version: z.literal(1),
  savedAt: z.iso.datetime(),
  /** SHA-256 da lista de itens */
  checksum: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      versionId: z.string(),
      validUntil: day.nullable(),
      contentHash: z.string(),
      content: z.object({
        area: z.string(),
        topic: z.string(),
        mainQuestion: z.string(),
        variations: z.array(z.string()),
        approvedAnswer: z.string(),
        audience: storedAudienceSchema,
        sensitive: z.boolean(),
        reviewOwner: z.string(),
        reviewedOn: day,
        internalNote: z.string().nullable(),
      }),
    }),
  ),
});

const checksumOf = (items: unknown) => createHash('sha256').update(JSON.stringify(items)).digest('hex');

export class FileKnowledgeCopy implements KnowledgeCopy {
  constructor(readonly path: string) {}

  /** Escreve em outro arquivo e renomeia por cima: uma queda no meio não estraga a cópia anterior */
  async save(items: readonly PublishedItem[]): Promise<void> {
    const content = { version: 1, savedAt: new Date().toISOString(), checksum: checksumOf(items), items };
    await mkdir(dirname(this.path), { recursive: true });
    const tempPath = `${this.path}.tmp`;
    const file = await open(tempPath, 'w');
    try {
      await file.writeFile(JSON.stringify(content, null, 2), 'utf8');
      // No disco antes de trocar o nome: senão, uma queda de energia poderia deixar o arquivo novo vazio
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tempPath, this.path);
  }

  async load(): Promise<LoadedCopy> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      throw new Error(code === 'ENOENT' ? 'there is no copy yet' : `the copy could not be read (${code})`, { cause: error });
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      throw new Error('the copy is not valid JSON', { cause: error });
    }
    const result = copySchema.safeParse(data);
    if (!result.success) throw new Error('the copy has an unexpected format');
    // Sobre os dados lidos, e não sobre o resultado do zod, que pode mudar a ordem das chaves
    if (checksumOf((data as { items: unknown }).items) !== result.data.checksum) {
      throw new Error('the copy checksum does not match');
    }
    return { items: result.data.items, savedAt: new Date(result.data.savedAt) };
  }
}
