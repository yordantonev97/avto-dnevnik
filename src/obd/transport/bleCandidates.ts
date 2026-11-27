// UUID-и на BLE услуги, които ползват ELM327 адаптерите.
// Web Bluetooth дава достъп само до услуги, изброени предварително, затова
// пазим списък с известните + един, който потребителят въвежда ръчно
// (прочетен от nRF Connect). Точният UUID на vLinker MC+ още не е потвърден.

export const KNOWN_SERVICES: { uuid: BluetoothServiceUUID; note: string }[] = [
  { uuid: 0xfff0, note: 'FFF0 — най-често (OBDLink CX, много клонинги)' },
  { uuid: 0xffe0, note: 'FFE0 — HM-10 тип модули' },
  { uuid: 0x18f0, note: '18F0 — някои ELM327 BLE' },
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

/** Нормализира "FFF0" → 0xfff0, а пълен UUID оставя като текст. */
export function normalizeUuid(input: string): BluetoothServiceUUID {
  const s = input.trim().toLowerCase();
  if (/^(0x)?[0-9a-f]{4}$/.test(s)) return parseInt(s.replace('0x', ''), 16);
  return s;
}

export function candidateServices(): BluetoothServiceUUID[] {
  const list: BluetoothServiceUUID[] = KNOWN_SERVICES.map((s) => s.uuid);
  const custom = getCustomServiceUuid();
  if (custom) list.unshift(normalizeUuid(custom));
  return list;
}
