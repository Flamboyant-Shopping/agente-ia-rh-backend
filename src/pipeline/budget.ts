// Gasto diário com o Claude, em memória (fonte da verdade) e salvo pelo RuntimeState a cada mudança.
// O dia vira à meia-noite de Brasília.

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "AAAA-MM-DD" no fuso America/Sao_Paulo */
export function dayInSaoPaulo(date: Date): string {
  return dayFormat.format(date);
}

/** Gasto salvo: o dia ("AAAA-MM-DD" em São Paulo) e o valor */
export interface DailySpend {
  dia: string;
  gastoUsd: number;
}

export class DailyBudget {
  private day: string;
  /** Gasto de hoje que veio de execuções anteriores (arquivo ou banco) */
  private spentBeforeStart = 0;
  /** Gasto de hoje desta execução: separado, para a conciliação com o banco não contar nada duas vezes */
  private spentSinceStart = 0;
  private suspended = false;
  /** Avisado a cada mudança do gasto (o RuntimeState grava o snapshot) */
  onChange?: () => void;

  constructor(
    readonly limitUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.day = dayInSaoPaulo(this.now());
  }

  private rollOverDay() {
    const today = dayInSaoPaulo(this.now());
    if (today !== this.day) {
      this.day = today;
      this.spentBeforeStart = 0;
      this.spentSinceStart = 0;
      // O gasto desconhecido era de outro dia
      this.suspended = false;
      this.onChange?.();
    }
  }

  /** Dia atual ("AAAA-MM-DD" em São Paulo) */
  today(): string {
    this.rollOverDay();
    return this.day;
  }

  spentTodayUsd(): number {
    this.rollOverDay();
    return this.spentBeforeStart + this.spentSinceStart;
  }

  isExhausted(): boolean {
    return this.spentTodayUsd() >= this.limitUsd;
  }

  /** O gasto anterior de hoje é desconhecido: o Claude não pode ser chamado até a conciliação com o banco */
  isSuspended(): boolean {
    this.rollOverDay();
    return this.suspended;
  }

  setSuspended(suspended: boolean) {
    this.rollOverDay();
    this.suspended = suspended;
  }

  /** Zera o gasto do dia (usado nos testes) */
  reset() {
    this.spentBeforeStart = 0;
    this.spentSinceStart = 0;
    this.suspended = false;
    this.onChange?.();
  }

  add(usd: number) {
    this.rollOverDay();
    this.spentSinceStart += usd;
    this.onChange?.();
  }

  snapshot(): DailySpend {
    return { dia: this.today(), gastoUsd: this.spentTodayUsd() };
  }

  /** Restaura o gasto salvo; se for de outro dia (fuso de São Paulo), descarta. Devolve se restaurou. */
  restore(saved: DailySpend): boolean {
    this.rollOverDay();
    if (saved.dia !== this.day) return false;
    this.spentBeforeStart = saved.gastoUsd;
    this.spentSinceStart = 0;
    return true;
  }

  /**
   * Compara com a soma do banco, que só pode ter as chamadas anteriores a esta execução. Vale o maior valor entre o
   * arquivo e o banco, mais o gasto desta execução. Repetir não muda o resultado.
   */
  reconcile(stored: DailySpend) {
    this.rollOverDay();
    if (stored.dia === this.day) this.spentBeforeStart = Math.max(this.spentBeforeStart, stored.gastoUsd);
    this.suspended = false;
    this.onChange?.();
  }
}
