/** Статистика на един показател за една сесия. */
export interface SignalStats {
  count: number;
  mean: number;
  min: number;
  max: number;
  p95: number;
}

const SAMPLE_CAP = 4000;

/** Натрупва стойности с ограничена памет (резервоарна извадка за 95-и перцентил). */
export class StatsAccumulator {
  private count = 0;
  private sum = 0;
  private min = Infinity;
  private max = -Infinity;
  private sample: number[] = [];

  add(v: number): void {
    this.count++;
    this.sum += v;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
    if (this.sample.length < SAMPLE_CAP) this.sample.push(v);
    else {
      const j = Math.floor(Math.random() * this.count);
      if (j < SAMPLE_CAP) this.sample[j] = v;
    }
  }

  result(): SignalStats | null {
    if (!this.count) return null;
    const sorted = [...this.sample].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const r = (x: number) => Math.round(x * 100) / 100;
    return { count: this.count, mean: r(this.sum / this.count), min: r(this.min), max: r(this.max), p95: r(p95) };
  }
}

export interface SessionSummary {
  id: string;
  profileId: string;
  startedAt: number;
  endedAt: number;
  odoStart?: number;
  odoEnd?: number;
  distanceKm: number;
  /** Само при загрял двигател (охладителна ≥ 80 °C) — за честни сравнения. */
  warm: Record<string, SignalStats>;
  all: Record<string, SignalStats>;
  analysis?: string;
}

export interface WindowStats {
  sessions: number;
  mean: number;
  p95: number;
  spread: number;
}

/** Статистика за прозорец от последните `windowKm` километра преди `currentOdo`. */
export function windowStats(
  history: SessionSummary[],
  signalId: string,
  currentOdo: number,
  windowKm: number,
): WindowStats | null {
  const inWin = history.filter(
    (s) => s.odoEnd !== undefined && s.odoEnd <= currentOdo && s.odoEnd >= currentOdo - windowKm && s.warm[signalId],
  );
  if (!inWin.length) return null;
  let w = 0;
  let mean = 0;
  let p95 = 0;
  for (const s of inWin) {
    const st = s.warm[signalId];
    mean += st.mean * st.count;
    p95 += st.p95 * st.count;
    w += st.count;
  }
  mean /= w;
  p95 /= w;
  const means = inWin.map((s) => s.warm[signalId].mean);
  const avg = means.reduce((a, b) => a + b, 0) / means.length;
  const spread = Math.sqrt(means.reduce((a, b) => a + (b - avg) ** 2, 0) / means.length);
  const r = (x: number) => Math.round(x * 100) / 100;
  return { sessions: inWin.length, mean: r(mean), p95: r(p95), spread: r(spread) };
}

export type Verdict = 'ok' | 'watch' | 'anomaly' | 'no-history';

/** Отклонение на текущата сесия спрямо прозорец от историята. */
export function compare(current: SignalStats | undefined, win: WindowStats | null): { verdict: Verdict; delta?: number } {
  if (!current || !win || win.sessions < 3) return { verdict: 'no-history' };
  const delta = Math.round((current.mean - win.mean) * 100) / 100;
  // Праг: поне 2 пъти обичайното разсейване между сесиите, но не по-малко от 3% от средното.
  const tol = Math.max(2 * win.spread, Math.abs(win.mean) * 0.03, 0.5);
  const verdict = Math.abs(delta) > 2 * tol ? 'anomaly' : Math.abs(delta) > tol ? 'watch' : 'ok';
  return { verdict, delta };
}
