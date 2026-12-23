import { copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { emptyState, stateSchema, type PersistedState, type StateStorage, type StorageLogger } from './storage.js';

// Estado em arquivo JSON local. Gravação atômica: escreve no .tmp e renomeia por cima (queda no meio não corrompe).
// Arquivo ilegível não derruba a API: aviso no log, estado vazio e cópia em .corrompido (só a mais recente).

export class FileStateStorage implements StateStorage {
  constructor(
    readonly path: string,
    private readonly logger: StorageLogger = console,
  ) {}

  async load(): Promise<PersistedState> {
    let content: string;
    try {
      content = await readFile(this.path, 'utf8');
    } catch (error) {
      // Primeira subida: ainda não há arquivo
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState();
      this.logger.warn(`[estado] não foi possível ler ${this.path} (${String(error)}); subindo com estado vazio`);
      return emptyState();
    }

    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch {
      return this.discard('JSON inválido');
    }
    const result = stateSchema.safeParse(data);
    if (!result.success) return this.discard('fora do formato');
    return result.data;
  }

  async save(state: PersistedState): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tempPath = `${this.path}.tmp`;
    await writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8');
    await rename(tempPath, this.path);
  }

  private get corruptedPath(): string {
    return `${this.path}.corrompido`;
  }

  async removeCorruptedCopy(before: Date): Promise<void> {
    try {
      const { mtime } = await stat(this.corruptedPath);
      if (mtime < before) await unlink(this.corruptedPath);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'ENOENT') this.logger.warn(`[state] failed to remove the old copy of the state file. Reason: ${code}`);
    }
  }

  /** Guarda o arquivo ruim em .corrompido (sobrescrevendo o anterior) e devolve o estado vazio */
  private async discard(reason: string): Promise<PersistedState> {
    const copyPath = this.corruptedPath;
    try {
      await copyFile(this.path, copyPath);
    } catch {
      // Sem a cópia, o aviso ainda sai e a API sobe
    }
    this.logger.warn(`[estado] ${this.path} ${reason}; cópia em ${copyPath}, subindo com estado vazio`);
    return emptyState();
  }
}
