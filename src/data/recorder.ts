import type { Reading } from '../obd/types';
import { StatsAccumulator, type SessionSummary } from './stats';
import { saveChunk, saveSession } from './db';

const WARM_COOLANT_C = 80;
const CHUNK_ROWS = 2000;

/** Записва една сесия: суровите стойности на парчета и статистиката (всички / загрял двигател). */
export class SessionRecorder {
  readonly id = `s_${new Date().toISOString().replace(/[:.]/g, '-')}`;
  readonly startedAt = Date.now();
  private all = new Map<string, StatsAccumulator>();
  private warm = new Map<string, StatsAccumulator>();
  private rows: [number, number, number][] = [];
  private signalIndex = new Map<string, number>();
  private signals: string[] = [];
  private seq = 0;
  private isWarm = false;
  odoStart?: number;
  odoEnd?: number;
  distanceKm = 0;

  constructor(private profileId: string) {}

  setCoolant(c: number | undefined): void {
    if (c !== undefined) this.isWarm = c >= WARM_COOLANT_C;
  }

  add(readings: Reading[]): void {
    for (const r of readings) {
      if (!this.all.has(r.signalId)) this.all.set(r.signalId, new StatsAccumulator());
      this.all.get(r.signalId)!.add(r.value);
      if (this.isWarm) {
        if (!this.warm.has(r.signalId)) this.warm.set(r.signalId, new StatsAccumulator());
        this.warm.get(r.signalId)!.add(r.value);
      }
      let i = this.signalIndex.get(r.signalId);
      if (i === undefined) {
        i = this.signals.length;
        this.signals.push(r.signalId);
        this.signalIndex.set(r.signalId, i);
      }
      this.rows.push([r.t, i, r.value]);
    }
    if (this.rows.length >= CHUNK_ROWS) void this.flush();
  }

  async flush(): Promise<void> {
    if (!this.rows.length) return;
    const rows = this.rows;
    this.rows = [];
    await saveChunk({ sessionId: this.id, seq: this.seq++, rows, signals: [...this.signals] });
  }

  /** Записва дотук, без да приключва — iOS може да затвори страницата на заден план. */
  async checkpoint(): Promise<void> {
    if (!this.signals.length) return;
    await this.flush();
    await saveSession(this.summary());
  }

  summary(endedAt = Date.now()): SessionSummary {
    const pick = (m: Map<string, StatsAccumulator>) => {
      const o: SessionSummary['all'] = {};
      for (const [k, acc] of m) {
        const r = acc.result();
        if (r) o[k] = r;
      }
      return o;
    };
    const odoEnd = this.odoEnd ?? (this.odoStart !== undefined ? this.odoStart + this.distanceKm : undefined);
    return {
      id: this.id,
      profileId: this.profileId,
      startedAt: this.startedAt,
      endedAt,
      odoStart: this.odoStart,
      odoEnd: odoEnd !== undefined ? Math.round(odoEnd) : undefined,
      distanceKm: Math.round(this.distanceKm * 10) / 10,
      all: pick(this.all),
      warm: pick(this.warm),
    };
  }

  async finish(endedAt?: number): Promise<SessionSummary> {
    await this.flush();
    const s = this.summary(endedAt);
    await saveSession(s);
    return s;
  }
}
