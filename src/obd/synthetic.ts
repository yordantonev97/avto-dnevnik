import type { Reading } from './types';
import { ALIASES } from './signals';

/** По-дълга дупка в данните не се брои за изминат път — не знаем как е карано. */
const MAX_SPEED_GAP_MS = 10_000;

/** Изчислява производните показатели от последните стойности. */
export class SyntheticCalculator {
  private last = new Map<string, Reading>();
  private lastSpeedT = 0;
  distanceKm = 0;

  private get(alias: keyof typeof ALIASES): number | undefined {
    for (const id of ALIASES[alias]) {
      const r = this.last.get(id);
      if (r && Date.now() - r.t < 10_000) return r.value;
    }
    return undefined;
  }

  push(readings: Reading[]): Reading[] {
    for (const r of readings) this.last.set(r.signalId, r);
    const t = readings[0]?.t ?? Date.now();
    const out: Reading[] = [];

    const speed = this.get('speed');
    if (speed !== undefined && readings.some((r) => ALIASES.speed.includes(r.signalId))) {
      if (this.lastSpeedT && t - this.lastSpeedT <= MAX_SPEED_GAP_MS) this.distanceKm += (speed * (t - this.lastSpeedT)) / 3_600_000;
      this.lastSpeedT = t;
      out.push({ t, signalId: 'SYN_DISTANCE', value: Math.round(this.distanceKm * 100) / 100 });
    }

    // Разход по MAF: бензин, стехиометрия 14,7:1, плътност ~745 г/л.
    const maf = this.get('maf');
    if (maf !== undefined && readings.some((r) => ALIASES.maf.includes(r.signalId))) {
      const lh = (maf * 3600) / (14.7 * 745);
      out.push({ t, signalId: 'SYN_FUEL_LH', value: Math.round(lh * 100) / 100 });
      if (speed !== undefined && speed > 5) {
        out.push({ t, signalId: 'SYN_FUEL_L100', value: Math.round(((lh / speed) * 100) * 10) / 10 });
      }
    }

    const stft = this.get('stft1');
    const ltft = this.get('ltft1');
    if (stft !== undefined && ltft !== undefined && readings.some((r) => [...ALIASES.stft1, ...ALIASES.ltft1].includes(r.signalId))) {
      out.push({ t, signalId: 'SYN_TRIM_B1', value: Math.round((stft + ltft) * 10) / 10 });
    }
    for (const r of out) this.last.set(r.signalId, r);
    return out;
  }

  latest(id: string): Reading | undefined {
    return this.last.get(id);
  }

  coolant(): number | undefined {
    return this.get('coolant');
  }

  odometer(): number | undefined {
    return this.get('odo');
  }
}
