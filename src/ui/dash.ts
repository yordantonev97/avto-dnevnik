import type { Reading, SignalDef } from '../obd/types';
import { ALIASES, DASH_ITEMS } from '../obd/signals';

export interface TileData {
  id: string;
  label: string;
  /** Сигналът, от който идва стойността (за историята и мерните единици). */
  sourceId: string;
  sig?: SignalDef;
  value?: number;
}

/** Плочка = псевдоним (rpm, atf…) или конкретен сигнал. Псевдонимът взима първия отговорил сигнал. */
export function resolveTile(id: string, values: Record<string, Reading>, byId: Map<string, SignalDef>): TileData {
  const item = DASH_ITEMS[id];
  if (item && ALIASES[id]) {
    const src = ALIASES[id].find((s) => values[s] !== undefined) ?? ALIASES[id][0];
    const base = byId.get(src);
    const sig: SignalDef = { ...(base ?? { id: src, name: item.label, nameEn: id, bix: 0, len: 0, group: item.group }), unit: item.unit };
    return { id, label: item.label, sourceId: src, sig, value: values[src]?.value };
  }
  const sig = byId.get(id);
  return { id, label: sig?.name ?? id, sourceId: id, sig, value: values[id]?.value };
}
