import type { Transport } from './Transport';
import { NAME_PREFIXES, candidateServices } from './bleCandidates';
import { errorText, isUserCancel } from '../errors';

export interface BleChannelInfo {
  service: string;
  notify: string;
  write: string;
  writeWithoutResponse: boolean;
}

/** BLE връзка към ELM327 адаптер чрез Web Bluetooth (в iOS — през браузъра Bluefy). */
export class WebBluetoothTransport implements Transport {
  readonly name = 'Bluetooth';
  private device?: BluetoothDevice;
  private writeChar?: BluetoothRemoteGATTCharacteristic;
  private notifyChar?: BluetoothRemoteGATTCharacteristic;
  private dataCbs: ((s: string) => void)[] = [];
  private discCbs: (() => void)[] = [];
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
  info?: BleChannelInfo;

  constructor(private opts: { acceptAll?: boolean; log?: (msg: string) => void } = {}) {}

  private get log() {
    return this.opts.log;
  }

  static isAvailable(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect(): Promise<void> {
    if (!WebBluetoothTransport.isAvailable()) {
      throw new Error('Този браузър няма Bluetooth. На iPhone отвори страницата в Bluefy.');
    }
    const optionalServices = candidateServices();
    const all = { acceptAllDevices: true, optionalServices };
    const filtered = { filters: NAME_PREFIXES.map((namePrefix) => ({ namePrefix })), optionalServices };
    try {
      this.device = await navigator.bluetooth.requestDevice(this.opts.acceptAll ? all : filtered);
    } catch (e) {
      if (isUserCancel(e)) throw new Error('Изборът на адаптер е отказан.');
      if (this.opts.acceptAll) throw new Error(`Търсене на адаптер: ${errorText(e)}`);
      // Някои браузъри (Bluefy) не приемат филтъра по име — показваме всички устройства.
      this.log?.(`Търсене с филтър: ${errorText(e)}. Показвам всички устройства…`);
      try {
        this.device = await navigator.bluetooth.requestDevice(all);
      } catch (e2) {
        if (isUserCancel(e2)) throw new Error('Изборът на адаптер е отказан.');
        throw new Error(`Търсене на адаптер: ${errorText(e2)}`);
      }
    }
    this.log?.(`Избран: ${this.device.name ?? '(без име)'}`);
    this.device.addEventListener('gattserverdisconnected', () => this.discCbs.forEach((cb) => cb()));
    let server: BluetoothRemoteGATTServer;
    try {
      server = await this.device.gatt!.connect();
    } catch (e) {
      throw new Error(`Свързване с ${this.device.name ?? 'адаптера'}: ${errorText(e)}`);
    }
    this.log?.('Връзка с адаптера — търся услугата…');

    for (const uuid of optionalServices) {
      let service: BluetoothRemoteGATTService;
      try {
        service = await server.getPrimaryService(uuid);
      } catch {
        continue;
      }
      const chars = await service.getCharacteristics();
      const notify = chars.find((c) => c.properties.notify || c.properties.indicate);
      const write = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (notify && write) {
        this.log?.(`Услуга ${service.uuid}`);
        this.notifyChar = notify;
        this.writeChar = write;
        this.info = {
          service: service.uuid,
          notify: notify.uuid,
          write: write.uuid,
          // Без потвърждение е по-бързо (няма излишно чакане при всяка команда).
          writeWithoutResponse: write.properties.writeWithoutResponse,
        };
        break;
      }
    }
    if (!this.notifyChar || !this.writeChar) {
      server.disconnect();
      throw new Error(
        'Адаптерът е намерен, но не открих позната услуга. Прочети UUID-а с nRF Connect и го въведи в настройките.',
      );
    }
    this.notifyChar.addEventListener('characteristicvaluechanged', (ev) => {
      const v = (ev.target as BluetoothRemoteGATTCharacteristic).value;
      if (v) {
        const chunk = this.decoder.decode(v);
        this.dataCbs.forEach((cb) => cb(chunk));
      }
    });
    await this.notifyChar.startNotifications();
  }

  get deviceName(): string {
    return this.device?.name ?? 'адаптер';
  }

  async disconnect(): Promise<void> {
    try {
      await this.notifyChar?.stopNotifications();
    } catch {
      /* вече е прекъснато */
    }
    this.device?.gatt?.disconnect();
  }

  async write(text: string): Promise<void> {
    if (!this.writeChar) throw new Error('Няма връзка');
    const bytes = this.encoder.encode(text);
    // BLE по подразбиране пренася до 20 байта на запис.
    for (let i = 0; i < bytes.length; i += 20) {
      const part = bytes.slice(i, i + 20);
      if (this.info?.writeWithoutResponse) {
        try {
          await withTimeout(this.writeChar.writeValueWithoutResponse(part), 800);
          continue;
        } catch {
          // Някои браузъри/адаптери не го приемат или увисват — минаваме на запис с потвърждение.
          if (this.writeChar.properties.write) {
            this.info.writeWithoutResponse = false;
            this.log?.('Запис без потвърждение не работи — минавам на запис с потвърждение');
          } else throw new Error('Неуспешен запис към адаптера');
        }
      }
      await withTimeout(this.writeChar.writeValue(part), 2000);
    }
  }

  onData(cb: (chunk: string) => void): void {
    this.dataCbs.push(cb);
  }

  onDisconnect(cb: () => void): void {
    this.discCbs.push(cb);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Записът към адаптера увисна')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
