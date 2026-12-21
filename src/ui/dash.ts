import type { Reading, SignalDef } from '../obd/types';
import { ALIASES, DASH_ITEMS, DEFAULT_LIMITS, LIMIT_NOTES, NO_OK_NOTE, TRIM_IDS, TRIM_WARM_C, WARN_LIMITS } from '../obd/signals';
import { fmtValue, levelNote, limitLevel, worstLevel, type Level } from './format';

/** Стойност, по-стара от това, се показва като остаряла. */
export const STALE_MS = 5000;

/** Източниците им мерят на различни места или с различен мащаб. */
const STEADY = new Set(['atf', 'ambient']);

export interface TileData {
  id: string;
  label: string;
  /** Сигналът, от който идва стойността (за историята и мерните единици). */
  sourceId: string;
  sig?: SignalDef;
  value?: number;
  /** Кога е прочетена стойността (мс). */
  t?: number;
}

/** Плочка = псевдоним (rpm, atf…) или конкретен сигнал. Псевдонимът взима първия отговорил сигнал. */
export function resolveTile(id: string, values: Record<string, Reading>, byId: Map<string, SignalDef>): TileData {
  const item = DASH_ITEMS[id];
  if (item && ALIASES[id]) {
    // Най-прясната стойност: ако един източник спре да отговаря, плочката минава на друг.
    let src = ALIASES[id][0];
    for (const s of ALIASES[id]) if (values[s] && (!values[src] || values[s].t > values[src].t)) src = s;
    // Различни датчици (ATF, навън): държим първия, докато е пресен, за да не прескача числото.
    if (STEADY.has(id)) src = ALIASES[id].find((s) => values[s] && values[src].t - values[s].t <= STALE_MS) ?? src;
    const base = byId.get(src);
    const sig: SignalDef = { ...(base ?? { id: src, name: item.label, nameEn: id, bix: 0, len: 0, group: item.group }), unit: item.unit };
    return { id, label: item.label, sourceId: src, sig, value: values[src]?.value, t: values[src]?.t };
  }
  const sig = byId.get(id);
  return { id, label: sig?.name ?? id, sourceId: id, sig, value: values[id]?.value, t: values[id]?.t };
}

/** Цвят и надпис на плочката. coolant — текущата температура на двигателя, ако е известна. */
export function tileStatus(t: TileData, coolant?: number): { level?: Level; note?: string } {
  const { id, sourceId, value } = t;
  if (value === undefined) return {};
  if ((TRIM_IDS.has(id) || TRIM_IDS.has(sourceId)) && coolant !== undefined && coolant < TRIM_WARM_C) {
    return { note: 'загрява' };
  }
  const level = worstLevel(limitLevel(id, value), limitLevel(sourceId, value));
  if (!level) return {};
  if (level === 'bad') {
    const special = LIMIT_NOTES[id] ?? LIMIT_NOTES[sourceId];
    if (special) return { level, note: special };
  }
  if (level === 'ok' && (NO_OK_NOTE.has(id) || NO_OK_NOTE.has(sourceId))) return { level };
  return { level, note: levelNote(id, value, level) ?? levelNote(sourceId, value, level) };
}

/**
 * Старата обща плочка „Корекция гориво“ се заменя с кратка и дълга (банк 1).
 * Връща същия масив, ако няма какво да се променя.
 */
export function migrateTiles(saved: string[], max: number): string[] {
  const i = saved.indexOf('trim');
  if (i < 0 || saved.includes('stft1') || saved.includes('ltft1')) return saved;
  return [...saved.slice(0, i), 'stft1', 'ltft1', ...saved.slice(i + 1)].slice(0, max);
}

export type Scale = [low: number, high: number];

/** Място на стойността върху скалата в проценти (0–100). */
export function scalePct(v: number, [lo, hi]: Scale): number {
  return ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100;
}

/** Обща скала за трите температури — така се сравняват с един поглед. */
export const TEMP_SCALE: Scale = [40, 120];
const TEMP_IDS = new Set(['coolant', 'oil', 'atf', ...ALIASES.coolant, ...ALIASES.oil, ...ALIASES.atf]);

export type TileKind = 'temp' | 'trim' | 'small';

/** Как се показва плочката: температура с граници, корекция около нулата или само число. */
export function tileKind(id: string): TileKind {
  if (TEMP_IDS.has(id)) return 'temp';
  return TRIM_IDS.has(id) ? 'trim' : 'small';
}

export function tileLimits(t: TileData): { warn?: number; bad?: number } {
  return {
    warn: (WARN_LIMITS[t.id] ?? WARN_LIMITS[t.sourceId])?.high,
    bad: (DEFAULT_LIMITS[t.id] ?? DEFAULT_LIMITS[t.sourceId])?.high,
  };
}

/** Скалата на дъгата, когато показателят е голямата плочка; null = само число. */
export function heroScale(id: string): { scale: Scale; marks: string[] } | null {
  const marks = (lo: number, hi: number, step: number, div = 1) =>
    Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => String((lo + i * step) / div));
  if (id === 'rpm' || ALIASES.rpm.includes(id)) return { scale: [0, 7000], marks: marks(0, 7000, 1000, 1000) };
  if (id === 'speed' || ALIASES.speed.includes(id)) return { scale: [0, 200], marks: marks(0, 200, 40) };
  if (tileKind(id) === 'temp') return { scale: TEMP_SCALE, marks: marks(40, 120, 20) };
  if (id === 'voltage' || ALIASES.voltage.includes(id)) return { scale: [10, 16], marks: marks(10, 16, 1) };
  if (id === 'fuelL100' || id === 'SYN_FUEL_L100') return { scale: [0, 25], marks: marks(0, 25, 5) };
  return null;
}

/**
 * Числата на таблото имат постоянен брой знаци след запетаята, за да не
 * променят ширината си („13,9“ → „14,0“, а не „14“).
 */
export function fmtDash(t: TileData): string {
  const v = t.value;
  if (v === undefined) return '—';
  const fixed = (x: number, d: number) => {
    const s = Math.abs(x).toLocaleString('bg-BG', { minimumFractionDigits: d, maximumFractionDigits: d });
    return x < 0 && /[1-9]/.test(s) ? `−${s}` : s;
  };
  const kind = tileKind(t.id);
  if (kind === 'temp') return fixed(v, 0);
  if (kind === 'trim') return (v >= 0.05 ? '+' : '') + fixed(v, 1);
  if (t.sig?.unit === 'rpm') return String(Math.round(v / 10) * 10);
  if (t.sig?.unit === 'kilometersPerHour') return fixed(v, 0);
  if (t.sig?.unit === 'volts' || t.sig?.unit === 'litersPer100km') return fixed(v, 1);
  return fmtValue(t.sig, v);
}
