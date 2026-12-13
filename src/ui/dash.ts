import type { Reading, SignalDef } from '../obd/types';
import { ALIASES, DASH_ITEMS, LIMIT_NOTES, NO_OK_NOTE, TRIM_IDS, TRIM_WARM_C } from '../obd/signals';
import { levelNote, limitLevel, worstLevel, type Level } from './format';

/** Стойност, по-стара от това, се показва като остаряла. */
export const STALE_MS = 5000;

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
