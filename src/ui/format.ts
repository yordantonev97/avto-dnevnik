import type { SignalDef } from '../obd/types';
import { DEFAULT_LIMITS, UNIT_LABEL } from '../obd/signals';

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
