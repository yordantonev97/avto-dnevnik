import type { ElmClient } from './elm327';
import type { CommandDef, CommandState, Reading, VehicleProfile } from './types';
import { decodeSignal } from './decoder';

export interface PollerEvents {
  onReadings(readings: Reading[]): void;
  onCommandState?(id: string, state: CommandState, detail?: string): void;
  onStats?(stats: { requestsPerSec: number; cycle: number }): void;
  onError?(err: Error): void;
}

/**
 * Обикаля командите на три нива: бързите — всеки цикъл, средните — на всеки
 * 5-и цикъл, бавните — по една на цикъл, на ред. Команда, която два пъти
 * върне „няма данни“ или отказ, се изключва до края на сесията.
 */
export class Poller {
  private running = false;
  private cycle = 0;
  private slowIndex = 0;
  private failures = new Map<string, number>();
  private disabled = new Set<string>();
  private requests = 0;
  private windowStart = Date.now();
  readonly state = new Map<string, CommandState>();

  constructor(
    private elm: ElmClient,
    private profile: VehicleProfile,
    private events: PollerEvents,
    private enabled: (cmd: CommandDef) => boolean = () => true,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.running) {
      const batch = this.nextBatch();
      for (const cmd of batch) {
        if (!this.running) break;
        await this.run(cmd);
      }
      this.cycle++;
      const now = Date.now();
      if (now - this.windowStart >= 5000) {
        this.events.onStats?.({ requestsPerSec: (this.requests * 1000) / (now - this.windowStart), cycle: this.cycle });
        this.requests = 0;
        this.windowStart = now;
      }
      if (batch.length === 0) await new Promise((r) => setTimeout(r, 500));
    }
  }

  stop(): void {
    this.running = false;
  }

  private usable(c: CommandDef) {
    return !this.disabled.has(c.id) && this.enabled(c);
  }

  private nextBatch(): CommandDef[] {
    const cmds = this.profile.commands.filter((c) => this.usable(c));
    const fast = cmds.filter((c) => c.tier === 'fast');
    const medium = this.cycle % 5 === 0 ? cmds.filter((c) => c.tier === 'medium') : [];
    const slowAll = cmds.filter((c) => c.tier === 'slow');
    const slow = slowAll.length ? [slowAll[this.slowIndex++ % slowAll.length]] : [];
    return [...fast, ...medium, ...slow];
  }

  private async run(cmd: CommandDef): Promise<void> {
    try {
      this.requests++;
      const res = await this.elm.query(cmd);
      if (!res.ok || !res.data) {
        const n = (this.failures.get(cmd.id) ?? 0) + 1;
        this.failures.set(cmd.id, n);
        if (n >= 2) {
          this.disabled.add(cmd.id);
          this.state.set(cmd.id, 'unsupported');
          this.events.onCommandState?.(cmd.id, 'unsupported', res.error ?? (res.nrc ? `NRC 0x${res.nrc.toString(16)}` : ''));
        }
        return;
      }
      this.failures.set(cmd.id, 0);
      if (this.state.get(cmd.id) !== 'ok') {
        this.state.set(cmd.id, 'ok');
        this.events.onCommandState?.(cmd.id, 'ok');
      }
      const t = Date.now();
      const readings: Reading[] = [];
      for (const sig of cmd.signals) {
        const v = decodeSignal(res.data, sig);
        if (v !== null && Number.isFinite(v)) readings.push({ t, signalId: sig.id, value: v });
      }
      if (readings.length) this.events.onReadings(readings);
    } catch (e) {
      this.state.set(cmd.id, 'error');
      this.events.onError?.(e as Error);
    }
  }
}
