import type { Reading, SignalDef } from '../obd/types';
import { ALIASES, DASH_ITEMS } from '../obd/signals';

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
