// Разчитане на отговорите на ELM327 при включени заглавия (ATH1) и CAN.
// Всеки ред: 3 hex символа адрес + байтове, включително PCI байта на ISO-TP.
// Пример за многокадров отговор:
//   7E9100B6182...  (първи кадър, дължина 0x00B)
//   7E921....       (следващ кадър)

const ERROR_MARKERS = [
  'NO DATA',
  'CAN ERROR',
  'BUS INIT',
  'BUS ERROR',
  'UNABLE TO CONNECT',
  'STOPPED',
  'BUFFER FULL',
  'FB ERROR',
  'DATA ERROR',
  'ERR',
  '?',
];

export interface ParsedResponse {
  /** Сглобен отговор по адрес на изпращача */
  byHeader: Map<string, Uint8Array>;
  error?: string;
}

function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

export function parseElmResponse(text: string): ParsedResponse {
  const lines = text
    .split(/[\r\n]+/)
    .map((l) => l.replace(/\s+/g, '').toUpperCase())
    .filter((l) => l.length > 0 && l !== '>' && !l.startsWith('SEARCHING'));

  const byHeader = new Map<string, Uint8Array>();
  for (const l of lines) {
    const err = ERROR_MARKERS.find((m) => l.includes(m.replace(/\s+/g, '')));
    if (err) return { byHeader, error: err };
  }

  // Формат без заглавия (ATH0) за многокадрови: "014" / "0:4902..." — поддържаме и него.
  if (lines.some((l) => /^[0-9A-F]:/.test(l))) {
    const data: number[] = [];
    let total = 0;
    for (const l of lines) {
      const m = /^([0-9A-F]):([0-9A-F]+)$/.exec(l);
      if (m) data.push(...hexToBytes(m[2]));
      else if (/^[0-9A-F]{3}$/.test(l)) total = parseInt(l, 16);
    }
    byHeader.set('?', Uint8Array.from(total ? data.slice(0, total) : data));
    return { byHeader };
  }

  const frames = new Map<string, number[][]>();
  for (const l of lines) {
    if (!/^[0-9A-F]+$/.test(l) || l.length < 5) continue;
    const header = l.slice(0, 3);
    const bytes = hexToBytes(l.slice(3));
    if (!frames.has(header)) frames.set(header, []);
    frames.get(header)!.push(bytes);
  }

  for (const [header, list] of frames) {
    let expected = 0;
    const data: number[] = [];
    for (const f of list) {
      const pci = f[0] >> 4;
      if (pci === 0) {
        const len = f[0] & 0x0f;
        byHeader.set(header, Uint8Array.from(f.slice(1, 1 + len)));
        expected = -1;
        break;
      } else if (pci === 1) {
        expected = ((f[0] & 0x0f) << 8) | f[1];
        data.push(...f.slice(2));
      } else if (pci === 2) {
        data.push(...f.slice(1));
      }
    }
    if (expected > 0) byHeader.set(header, Uint8Array.from(data.slice(0, expected)));
  }
  return { byHeader };
}

export interface ServiceResult {
  ok: boolean;
  /** Данните след ехото на услугата и PID-а */
  data?: Uint8Array;
  /** Код от отрицателен отговор (0x7F), напр. 0x31 = requestOutOfRange */
  nrc?: number;
  error?: string;
  /** Отговорът е на друга заявка. */
  mismatch?: boolean;
}

/** Проверява дали отговорът е положителен за дадената заявка и връща чистите данни. */
export function extractServiceData(payload: Uint8Array, cmdHex: string): ServiceResult {
  const req = hexToBytes(cmdHex);
  if (payload.length === 0) return { ok: false, error: 'празен отговор' };
  if (payload[0] === 0x7f) return { ok: false, nrc: payload[2] };
  if (payload[0] !== req[0] + 0x40) return { ok: false, error: 'неочакван отговор', mismatch: true };
  for (let i = 1; i < req.length; i++) {
    if (payload[i] !== req[i]) return { ok: false, error: 'друг PID в отговора', mismatch: true };
  }
  return { ok: true, data: payload.slice(req.length) };
}
