import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Reconnector } from './reconnect';
import { ElmClient } from './elm327';
import { SyntheticCalculator } from './synthetic';
import { WebBluetoothTransport } from './transport/WebBluetoothTransport';

describe('връщане на връзката', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('опитва, докато адаптерът се върне', async () => {
    let n = 0;
    const r = new Reconnector({
      attempt: async () => {
        if (++n < 4) throw new Error('няма го');
      },
      isVisible: () => true,
      giveUpMs: 60_000,
    });
    const done = r.run();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await done).toBe('ok');
    expect(n).toBe(4);
  });

  it('отказва се след зададеното време, но само при видим екран', async () => {
    let visible = false;
    let result = '';
    const r = new Reconnector({
      attempt: async () => {
        throw new Error('няма го');
      },
      isVisible: () => visible,
      giveUpMs: 20_000,
    });
    void r.run().then((x) => (result = x));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(result).toBe('');
    visible = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(result).toBe('gave-up');
  });

  it('kick прескача паузата, cancel спира', async () => {
    let n = 0;
    const r = new Reconnector({
      attempt: async () => {
        n++;
        throw new Error('няма го');
      },
      isVisible: () => true,
      giveUpMs: 60_000,
    });
    const done = r.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(n).toBe(1);
    r.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(n).toBe(2);
    r.cancel();
    expect(await done).toBe('cancelled');
  });
});

describe('Bluetooth: същият адаптер без ново избиране', () => {
  afterEach(() => void vi.unstubAllGlobals());

  function fakeBluetooth() {
    const device = Object.assign(new EventTarget(), { name: 'vLinker MC-IOS' }) as EventTarget & { name: string; gatt?: unknown };
    const written: string[] = [];
    let char: EventTarget & { value?: Uint8Array };
    const gatt = {
      connected: false,
      connect: async () => {
        gatt.connected = true;
        // Всяка връзка дава нови обекти, както в истинския браузър.
        char = Object.assign(new EventTarget(), {
          uuid: 'c',
          properties: { notify: true, write: true, writeWithoutResponse: true },
          startNotifications: async () => undefined,
          stopNotifications: async () => undefined,
          writeValueWithoutResponse: async (b: Uint8Array) => void written.push(new TextDecoder().decode(b)),
        });
        return { getPrimaryService: async (uuid: string) => ({ uuid, getCharacteristics: async () => [char] }) };
      },
      disconnect: () => {
        if (!gatt.connected) return;
        gatt.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
    };
    device.gatt = gatt;
    const requestDevice = vi.fn(async () => device);
    vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
    const emit = (text: string) => {
      char.value = new TextEncoder().encode(text);
      char.dispatchEvent(new Event('characteristicvaluechanged'));
    };
    return { gatt, requestDevice, written, emit };
  }

  it('reconnect не отваря прозореца за избор и данните идват по веднъж', async () => {
    const bt = fakeBluetooth();
    const t = new WebBluetoothTransport();
    const got: string[] = [];
    const drops = vi.fn();
    t.onData((s) => got.push(s));
    t.onDisconnect(drops);
    await t.connect();
    bt.gatt.disconnect();
    expect(drops).toHaveBeenCalledTimes(1);
    expect(t.isConnected()).toBe(false);
    await expect(t.write('ATI\r')).rejects.toThrow('Няма връзка');

    await t.reconnect();
    expect(bt.requestDevice).toHaveBeenCalledTimes(1);
    expect(t.isConnected()).toBe(true);
    await t.write('ATI\r');
    expect(bt.written).toEqual(['ATI\r']);
    bt.emit('OK>');
    expect(got).toEqual(['OK>']);
  });

  it('„Край“ по време на опит не оставя връзката отворена', async () => {
    const bt = fakeBluetooth();
    const t = new WebBluetoothTransport();
    await t.connect();
    bt.gatt.disconnect();
    const attempt = t.reconnect();
    await t.disconnect();
    await expect(attempt).rejects.toThrow();
    expect(bt.gatt.connected).toBe(false);
  });
});

describe('път при дупка в данните', () => {
  it('времето без данни не се брои за изминати километри', () => {
    vi.useFakeTimers();
    const s = new SyntheticCalculator();
    const push = () => s.push([{ t: Date.now(), signalId: 'VSS', value: 90 }]);
    push();
    vi.advanceTimersByTime(4000);
    push();
    expect(s.distanceKm).toBeCloseTo(0.1);
    vi.advanceTimersByTime(20 * 60_000);
    push();
    expect(s.distanceKm).toBeCloseTo(0.1);
    vi.useRealTimers();
  });
});

describe('отговорите не се разминават с командите', () => {
  /** Отговаря след 40 мс. */
  function adapter() {
    let emit: (s: string) => void = () => undefined;
    const t = {
      name: 'test',
      connect: async () => undefined,
      disconnect: async () => undefined,
      onDisconnect: () => undefined,
      onData: (cb: (s: string) => void) => void (emit = cb),
      write: async (text: string) => {
        const c = text.trim();
        const reply = c.startsWith('AT') ? 'OK' : `7E80341${c.slice(2)}3C00000000`;
        setTimeout(() => emit(`${reply}\r\r>`), 40);
      },
    };
    return { t, emit: (s: string) => emit(s) };
  }
  const cmd = (id: string) => ({ id, hdr: '7E0', rax: '7E8', cmd: id, tier: 'fast', signals: [] }) as never;

  it('reset по средата на заявка (връщане от друго приложение)', async () => {
    const elm = new ElmClient(adapter().t);
    await elm.query(cmd('010D'));
    const cut = elm.query(cmd('010C'));
    cut.catch(() => undefined);
    await new Promise((r) => setTimeout(r, 5));
    elm.reset();
    await expect(cut).rejects.toThrow();
    for (const id of ['010D', '010C', '010D']) expect((await elm.query(cmd(id))).ok).toBe(true);
  });

  it('излишен стар отговор обърква най-много една заявка', async () => {
    const a = adapter();
    const elm = new ElmClient(a.t);
    await elm.query(cmd('010D'));
    const q = elm.query(cmd('010C'));
    await new Promise((r) => setTimeout(r, 5));
    a.emit('7E803410D3C00000000\r\r>');
    expect((await q).ok).toBe(false);
    for (const id of ['010D', '010C', '010D']) expect((await elm.query(cmd(id))).ok).toBe(true);
  });
});
