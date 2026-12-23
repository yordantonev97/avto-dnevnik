/** Паузи между опитите; последната се повтаря. */
const DELAYS_MS = [0, 500, 1000, 2000, 3000];

export interface ReconnectorOptions {
  /** Един опит за връзка — хвърля грешка, ако не е станало. */
  attempt: () => Promise<void>;
  /** Времето до отказ тече само докато страницата се вижда. */
  isVisible: () => boolean;
  giveUpMs: number;
  onFail?: (e: unknown, attempt: number) => void;
}

/**
 * Опитва да върне връзката, докато успее, бъде спрян или изтече времето.
 * iOS замразява страницата на заден план, затова `kick()` прескача паузата
 * веднага щом потребителят се върне.
 */
export class Reconnector {
  private cancelled = false;
  private wake?: () => void;

  constructor(private opts: ReconnectorOptions) {}

  async run(): Promise<'ok' | 'cancelled' | 'gave-up'> {
    let visibleMs = 0;
    for (let n = 0; !this.cancelled; n++) {
      const from = Date.now();
      const wasVisible = this.opts.isVisible();
      await this.pause(DELAYS_MS[Math.min(n, DELAYS_MS.length - 1)]);
      if (this.cancelled) break;
      try {
        await this.opts.attempt();
        return this.cancelled ? 'cancelled' : 'ok';
      } catch (e) {
        if (this.cancelled) break;
        this.opts.onFail?.(e, n + 1);
      }
      // Един опит трае най-много около половин минута; повече значи, че страницата е била замразена.
      if (wasVisible && this.opts.isVisible()) visibleMs += Math.min(Date.now() - from, 30_000);
      if (visibleMs >= this.opts.giveUpMs) return 'gave-up';
    }
    return 'cancelled';
  }

  /** Без чакане — следващият опит е веднага. */
  kick(): void {
    this.wake?.();
  }

  cancel(): void {
    this.cancelled = true;
    this.wake?.();
  }

  private pause(ms: number): Promise<void> {
    if (!ms) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.wake = undefined;
        resolve();
      };
      const t = setTimeout(done, ms);
      this.wake = done;
    });
  }
}
