import type { SignalDef } from './types';

/** Чете `len` бита от `bix` (big-endian, бит 0 = най-старшият бит на байт 0). */
export function extractBits(bytes: Uint8Array, bix: number, len: number): number | null {
  if (len <= 0 || bix < 0 || bix + len > bytes.length * 8) return null;
  let value = 0;
  for (let i = 0; i < len; i++) {
    const bit = bix + i;
    const byte = bytes[bit >> 3];
    const b = (byte >> (7 - (bit & 7))) & 1;
    value = value * 2 + b; // без побитови операции — работи и над 32 бита
  }
  return value;
}

/** Превръща суровите байтове в стойност по дефиницията на сигнала. null = няма валидна стойност. */
export function decodeSignal(bytes: Uint8Array, sig: SignalDef): number | null {
  let raw = extractBits(bytes, sig.bix ?? 0, sig.len);
  if (raw === null) return null;
  if (sig.sign && raw >= 2 ** (sig.len - 1)) raw -= 2 ** sig.len;
  const value = (raw * (sig.mul ?? 1)) / (sig.div ?? 1) + (sig.add ?? 0);
  if (sig.nullmax !== undefined && value >= sig.nullmax) return null;
  if (sig.nullmin !== undefined && value <= sig.nullmin) return null;
  return Math.round(value * 1000) / 1000;
}

/** Обратното: кодира стойност в байтовете (ползва се от симулатора и тестовете). */
export function encodeSignal(bytes: Uint8Array, sig: SignalDef, value: number): void {
  let raw = Math.round(((value - (sig.add ?? 0)) * (sig.div ?? 1)) / (sig.mul ?? 1));
  const maxRaw = 2 ** sig.len - 1;
  if (sig.sign && raw < 0) raw += 2 ** sig.len;
  raw = Math.max(0, Math.min(maxRaw, raw));
  const bix = sig.bix ?? 0;
  for (let i = sig.len - 1; i >= 0; i--) {
    const bit = bix + i;
    const mask = 1 << (7 - (bit & 7));
    if (raw % 2 === 1) bytes[bit >> 3] |= mask;
    else bytes[bit >> 3] &= ~mask;
    raw = Math.floor(raw / 2);
  }
}

/** Колко байта данни очаква командата (по най-далечния сигнал). */
export function payloadLength(signals: SignalDef[]): number {
  let bits = 0;
  for (const s of signals) bits = Math.max(bits, (s.bix ?? 0) + s.len);
  return Math.ceil(bits / 8);
}
