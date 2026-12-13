import type { SignalDef } from '../obd/types';
import { DEFAULT_LIMITS, WARN_LIMITS, UNIT_LABEL } from '../obd/signals';

export function fmtValue(sig: SignalDef | undefined, v: number | undefined): string {
  if (v === undefined) return '—';
  if (sig?.unit === 'offon' || sig?.unit === 'onoff') return v ? 'вкл.' : 'изкл.';
  if (sig?.unit === 'noyes' || sig?.unit === 'yesno') return v ? 'да' : 'не';
  if (sig?.map) return sig.map[String(v)] ?? String(v);
  const abs = Math.abs(v);
  let digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  if (sig?.unit === 'celsius') digits = Math.min(digits, 1);
  return v.toLocaleString('bg-BG', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function unitLabel(sig: SignalDef | undefined): string {
  if (!sig?.unit) return '';
  return UNIT_LABEL[sig.unit] ?? (['scalar', 'offon', 'noyes', 'onoff', 'yesno', 'unknown'].includes(sig.unit) ? '' : sig.unit);
}

export function outOfLimits(id: string, v: number | undefined, custom?: Record<string, { low?: number; high?: number }>): boolean {
  if (v === undefined) return false;
  const lim = custom?.[id] ?? DEFAULT_LIMITS[id];
  if (!lim) return false;
  return (lim.low !== undefined && v < lim.low) || (lim.high !== undefined && v > lim.high);
}

export type Level = 'ok' | 'warn' | 'bad';
type Lim = { low?: number; high?: number };

/** Ниво на стойността: зелено / жълто / червено; undefined, ако показателят няма граници. */
export function limitLevel(id: string, v: number | undefined, custom?: Record<string, Lim>): Level | undefined {
  if (v === undefined) return undefined;
  const bad = custom?.[id] ?? DEFAULT_LIMITS[id];
  const warn = WARN_LIMITS[id];
  if (!bad && !warn) return undefined;
  if (outOfLimits(id, v, custom)) return 'bad';
  if (warn && ((warn.low !== undefined && v < warn.low) || (warn.high !== undefined && v > warn.high))) return 'warn';
  return 'ok';
}

const RANK: Record<Level, number> = { ok: 1, warn: 2, bad: 3 };
/** По-тежкото от две нива. */
export function worstLevel(a: Level | undefined, b: Level | undefined): Level | undefined {
  if (!a) return b;
  if (!b) return a;
  return RANK[a] >= RANK[b] ? a : b;
}

/** Кратък текст за плочката: „норма“ или коя граница е премината. */
export function levelNote(id: string, v: number | undefined, level: Level | undefined): string | undefined {
  if (!level || v === undefined) return undefined;
  if (level === 'ok') return 'норма';
  const lim = level === 'bad' ? DEFAULT_LIMITS[id] : WARN_LIMITS[id];
  if (!lim) return level === 'bad' ? 'извън норма' : 'внимание';
  const n = (x: number) => x.toLocaleString('bg-BG', { maximumFractionDigits: 1 });
  if (lim.high !== undefined && v > lim.high) return `▲ над ${n(lim.high)}`;
  if (lim.low !== undefined && v < lim.low) return `▼ под ${n(lim.low)}`;
  return level === 'bad' ? 'извън норма' : 'внимание';
}
