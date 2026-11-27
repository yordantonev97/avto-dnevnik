import type { Transport } from './Transport';
import { NAME_PREFIXES, candidateServices } from './bleCandidates';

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

  constructor(private opts: { acceptAll?: boolean } = {}) {}

  static isAvailable(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect(): Promise<void> {
    if (!WebBluetoothTransport.isAvailable()) {
      throw new Error('Този браузър няма Bluetooth. На iPhone отвори страницата в Bluefy.');
    }
    const optionalServices = candidateServices();
    this.device = await navigator.bluetooth.requestDevice(
      this.opts.acceptAll
        ? { acceptAllDevices: true, optionalServices }
        : { filters: NAME_PREFIXES.map((namePrefix) => ({ namePrefix })), optionalServices },
    );
    this.device.addEventListener('gattserverdisconnected', () => this.discCbs.forEach((cb) => cb()));
    const server = await this.device.gatt!.connect();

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
        this.notifyChar = notify;
        this.writeChar = write;
        this.info = {
          service: service.uuid,
          notify: notify.uuid,
          write: write.uuid,
          writeWithoutResponse: !write.properties.write && write.properties.writeWithoutResponse,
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
      if (this.info?.writeWithoutResponse) await this.writeChar.writeValueWithoutResponse(part);
      else await this.writeChar.writeValue(part);
    }
  }

  onData(cb: (chunk: string) => void): void {
    this.dataCbs.push(cb);
  }

  onDisconnect(cb: () => void): void {
    this.discCbs.push(cb);
  }
}
