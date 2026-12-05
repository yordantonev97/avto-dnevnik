// UUID-и на BLE услуги, които ползват ELM327 адаптерите.
// Web Bluetooth дава достъп само до услуги, изброени предварително, затова
// пазим списък с известните + един, който потребителят въвежда ръчно
// (прочетен от nRF Connect). Точният UUID на vLinker MC+ още не е потвърден.

// Всички UUID-и са пълни текстови (128-битови): Bluefy не приема винаги
// кратките числови (0xfff0), а стандартът позволява и двете форми.
export const KNOWN_SERVICES: { uuid: string; note: string }[] = [
  { uuid: full16(0xfff0), note: 'FFF0 — най-често (OBDLink CX, много клонинги)' },
  { uuid: full16(0xffe0), note: 'FFE0 — HM-10 тип модули' },
  { uuid: full16(0x18f0), note: '18F0 — някои ELM327 BLE' },
  { uuid: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', note: 'Vgate iCar Pro BLE (непотвърден за MC+)' },
];

export const NAME_PREFIXES = ['vLinker', 'VLINK', 'IOS-Vlink', 'OBD', 'Vgate', 'VEEPEAK', 'OBDII'];

const STORAGE_KEY = 'obd.customServiceUuid';

export function getCustomServiceUuid(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setCustomServiceUuid(uuid: string | null): void {
  try {
    if (uuid) localStorage.setItem(STORAGE_KEY, uuid.trim().toLowerCase());
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* хранилището може да липсва */
  }
}

/** 16-битов UUID (напр. 0xfff0) → пълен текстов UUID. */
export function full16(n: number): string {
  return `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
}

/** Нормализира "FFF0" / "0xFFF0" / пълен UUID → пълен текстов UUID с малки букви. */
export function normalizeUuid(input: string): string {
  const s = input.trim().toLowerCase();
  if (/^(0x)?[0-9a-f]{4}$/.test(s)) return full16(parseInt(s.replace('0x', ''), 16));
  if (/^(0x)?[0-9a-f]{8}$/.test(s)) return `${s.replace('0x', '')}-0000-1000-8000-00805f9b34fb`;
  return s;
}

export function candidateServices(): string[] {
  const list: string[] = KNOWN_SERVICES.map((s) => s.uuid);
  const custom = getCustomServiceUuid();
  if (custom) list.unshift(normalizeUuid(custom));
  return list;
}
