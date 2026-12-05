// Тестова страница за адаптера: работи без React, за да е максимално проста.
import { KNOWN_SERVICES, NAME_PREFIXES, normalizeUuid, setCustomServiceUuid, getCustomServiceUuid } from '../obd/transport/bleCandidates';
import { errorText, isUserCancel } from '../obd/errors';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const logEl = $('log');
const lines: string[] = [];

function log(s: string) {
  const line = `${new Date().toLocaleTimeString('bg-BG')} ${s}`;
  lines.push(line);
  logEl.textContent = lines.join('\n');
  logEl.scrollTop = logEl.scrollHeight;
}

let device: BluetoothDevice | undefined;
let writeChar: BluetoothRemoteGATTCharacteristic | undefined;
let wwr = false;
let connectedAt = 0;
let rxBuf = '';
const enc = new TextEncoder();
const dec = new TextDecoder();

const uuidInput = $<HTMLInputElement>('uuid');
uuidInput.value = getCustomServiceUuid() ?? '';
uuidInput.addEventListener('change', () => setCustomServiceUuid(uuidInput.value || null));

function services(): string[] {
  const list: string[] = KNOWN_SERVICES.map((s) => s.uuid);
  if (uuidInput.value.trim()) list.unshift(normalizeUuid(uuidInput.value));
  return list;
}

async function connect(acceptAll: boolean) {
  if (!navigator.bluetooth) {
    log('Няма Web Bluetooth в този браузър. Отвори страницата в Bluefy.');
    return;
  }
  try {
    const optionalServices = services();
    const all = { acceptAllDevices: true, optionalServices };
    try {
      device = await navigator.bluetooth.requestDevice(
        acceptAll ? all : { filters: NAME_PREFIXES.map((namePrefix) => ({ namePrefix })), optionalServices },
      );
    } catch (e) {
      if (acceptAll || isUserCancel(e)) throw e;
      log(`Търсене с филтър: ${errorText(e)}. Показвам всички устройства…`);
      device = await navigator.bluetooth.requestDevice(all);
    }
    log(`Избрано устройство: ${device.name ?? '(без име)'} id=${device.id}`);
    device.addEventListener('gattserverdisconnected', () => {
      const secs = connectedAt ? Math.round((Date.now() - connectedAt) / 1000) : 0;
      log(`!!! ВРЪЗКАТА ПРЕКЪСНА след ${secs} с`);
      connectedAt = 0;
    });
    const server = await device.gatt!.connect();
    connectedAt = Date.now();
    log('GATT свързан. Търся услуги…');
    for (const uuid of optionalServices) {
      try {
        const svc = await server.getPrimaryService(uuid);
        log(`Услуга ${svc.uuid}`);
        for (const c of await svc.getCharacteristics()) {
          const p = c.properties;
          const props = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((k) => p[k as keyof BluetoothCharacteristicProperties]);
          log(`  характеристика ${c.uuid} [${props.join(', ')}]`);
          if (!writeChar && (p.write || p.writeWithoutResponse)) {
            writeChar = c;
            wwr = !p.write && p.writeWithoutResponse;
          }
          if (p.notify || p.indicate) {
            c.addEventListener('characteristicvaluechanged', (ev) => {
              const v = (ev.target as BluetoothRemoteGATTCharacteristic).value;
              if (!v) return;
              rxBuf += dec.decode(v);
              let i;
              while ((i = rxBuf.indexOf('>')) >= 0) {
                const msg = rxBuf.slice(0, i).replace(/\r/g, '\n').trim();
                rxBuf = rxBuf.slice(i + 1);
                log(`< ${msg.split('\n').filter(Boolean).join(' | ')}`);
              }
            });
            await c.startNotifications();
            log(`  абониран за ${c.uuid}`);
          }
        }
      } catch {
        /* услугата я няма */
      }
    }
    log(writeChar ? `Готово. Пиша в ${writeChar.uuid}` : 'Не намерих характеристика за запис — прати ми дневника и UUID-ите от nRF Connect.');
  } catch (e) {
    log(`Грешка: ${errorText(e)}`);
  }
}

async function send(cmd: string) {
  if (!writeChar) {
    log('Първо свържи адаптера.');
    return;
  }
  log(`> ${cmd}`);
  const bytes = enc.encode(cmd + '\r');
  for (let i = 0; i < bytes.length; i += 20) {
    const part = bytes.slice(i, i + 20);
    if (wwr) await writeChar.writeValueWithoutResponse(part);
    else await writeChar.writeValue(part);
  }
}

async function sendSeq(cmds: string[]) {
  for (const c of cmds) {
    await send(c);
    await new Promise((r) => setTimeout(r, c === 'ATZ' ? 1500 : 400));
  }
}

const QUICK: [string, string[]][] = [
  ['Начало', ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP6', 'ATI', 'ATRV']],
  ['Обороти', ['ATSH7DF', 'ATCRA', '010C']],
  ['Двигател 21 01', ['ATSH7E0', 'ATCRA7E8', '2101']],
  ['ATF 21 82', ['ATSH7E1', 'ATCRA7E9', '2182']],
  ['ATF 21 D9', ['ATSH7E1', 'ATCRA7E9', '21D9']],
  ['Километраж', ['ATSH7E0', 'ATCRA7E8', '2128']],
  ['Гуми', ['ATSH750', 'ATCRA758', '2130']],
  ['Табло 21 13', ['ATSH7C0', 'ATCRA7C8', '2113']],
  ['Кодове', ['ATSH7DF', 'ATCRA', '03']],
];
const quick = $('quick');
for (const [label, cmds] of QUICK) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => void sendSeq(cmds);
  quick.appendChild(b);
}

$('scan').onclick = () => void connect(false);
$('scanAll').onclick = () => void connect(true);
$('disc').onclick = () => device?.gatt?.disconnect();
$('send').onclick = () => {
  const i = $<HTMLInputElement>('cmd');
  if (i.value.trim()) void send(i.value.trim().toUpperCase());
  i.value = '';
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    log('Дневникът е копиран.');
  } catch {
    log('Не можах да копирам — маркирай текста ръчно.');
  }
};
$('clear').onclick = () => {
  lines.length = 0;
  logEl.textContent = '';
};

let wl: WakeLockSentinel | null = null;
$('wakelock').onclick = async () => {
  try {
    wl = await navigator.wakeLock.request('screen');
    $('wl').textContent = 'Заключване на екрана: изключено (екранът ще свети)';
    log('Wake Lock: включен');
    wl.addEventListener('release', () => log('Wake Lock: освободен'));
  } catch (e) {
    $('wl').textContent = 'Заключване на екрана: не се поддържа тук';
    log(`Wake Lock: не се поддържа (${errorText(e)})`);
  }
};
document.addEventListener('visibilitychange', () => log(`Страницата е ${document.visibilityState === 'visible' ? 'видима' : 'скрита'}`));
setInterval(() => {
  $('up').textContent = connectedAt ? `Връзка: ${Math.round((Date.now() - connectedAt) / 1000)} с без прекъсване` : 'Връзка: няма';
}, 1000);

log('Страницата е заредена. Включи запалването и натисни „Сканирай и свържи“.');
