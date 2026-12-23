import { exportEmployeeControl, setEmployeeControlOnChange, restoreEmployeeControl } from '../pipeline/employee-control.js';
import type { DailyBudget } from '../pipeline/budget.js';
import type { PersistedState, StateStorage, StorageLogger } from './storage.js';

// Liga o armazenamento ao orçamento e ao controle por perfil: restaura ao subir e grava a cada mudança.
// As gravações vão numa fila de uma por vez; mudanças durante uma gravação viram uma só, com o estado mais recente.
// Falha ao gravar não derruba a API: só o aviso no log (a memória continua valendo).

/** Gravação no banco das mudanças do controle por perfil; só existe com DATABASE_URL */
export interface StateSync {
  sync(): Promise<void>;
}

export class RuntimeState {
  private writing: Promise<void> = Promise.resolve();
  private pending = false;

  constructor(
    private readonly storage: StateStorage,
    private readonly budget: DailyBudget,
    private readonly logger: StorageLogger = console,
    private readonly database?: StateSync,
  ) {}

  /** Restaura o estado salvo (gasto de outro dia e bloqueios vencidos são descartados) e passa a gravar as mudanças */
  async load() {
    const state = await this.storage.load();
    if (state.orcamento) this.budget.restore(state.orcamento);
    // Com banco, um arquivo perdido ou ilegível deixa o gasto desconhecido até o banco responder.
    // Sem banco, sobe zerado, como sempre
    const incomplete = this.database !== undefined && !state.orcamento;
    this.budget.setSuspended(incomplete);
    restoreEmployeeControl(state.perfis, !incomplete);
    this.budget.onChange = () => this.schedule();
    setEmployeeControlOnChange(() => {
      this.schedule();
      void this.database?.sync();
    });
  }

  snapshot(): PersistedState {
    return {
      // Gasto desconhecido não vai para o arquivo como zero: outro reinício o tomaria por certo
      ...(!this.budget.isSuspended() && { orcamento: this.budget.snapshot() }),
      perfis: exportEmployeeControl(this.database !== undefined),
    };
  }

  private schedule() {
    if (this.pending) return;
    this.pending = true;
    this.writing = this.writing.then(async () => {
      this.pending = false;
      try {
        await this.storage.save(this.snapshot());
      } catch (error) {
        this.logger.warn(`[estado] falha ao gravar o estado (${String(error)}); segue em memória`);
      }
    });
  }

  /** Espera a última gravação (encerramento do servidor e testes) */
  waitForWrites(): Promise<void> {
    return this.writing;
  }

  /** Para de gravar (fecha o app; nos testes, simula o processo que caiu) */
  shutdown() {
    this.budget.onChange = undefined;
    setEmployeeControlOnChange(undefined);
  }
}
