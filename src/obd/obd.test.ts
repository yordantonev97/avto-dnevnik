import { describe, expect, it } from 'vitest';
import { decodeSignal, encodeSignal, extractBits } from './decoder';
import { extractServiceData, parseElmResponse } from './isotp';
import { ElmClient } from './elm327';
import { Poller } from './poller';
import { SimulatorTransport } from './transport/SimulatorTransport';
import { DEFAULT_PROFILE } from './signals';
import type { Reading, SignalDef } from './types';
import type { Transport } from './transport/Transport';
import { StatsAccumulator, compare, windowStats, type SessionSummary } from '../data/stats';

const sig = (o: Partial<SignalDef>): SignalDef => ({ id: 'x', name: 'x', nameEn: 'x', bix: 0, len: 8, group: 'g', ...o });

describe('decoder', () => {
  it('чете битове big-endian от най-старшия бит', () => {
    const b = Uint8Array.from([0b1010_0000, 0xff]);
    expect(extractBits(b, 0, 1)).toBe(1);
    expect(extractBits(b, 1, 1)).toBe(0);
    expect(extractBits(b, 8, 8)).toBe(255);
    expect(extractBits(b, 4, 8)).toBe(0x0f);
  });

  it('ATF по формулата на Toyota 21 82: (A*256+B)/256-40', () => {
    // 85 °C → (85+40)*256 = 32000 = 0x7D00
    const atf = sig({ len: 16, div: 256, add: -40 });
    expect(decodeSignal(Uint8Array.from([0x7d, 0x00]), atf)).toBe(85);
  });

  it('стандартни PID-ове: обороти (010C) и охладителна (0105)', () => {
    expect(decodeSignal(Uint8Array.from([0x1a, 0xf8]), sig({ len: 16, div: 4 }))).toBe(1726);
    expect(decodeSignal(Uint8Array.from([0x7b]), sig({ add: -40 }))).toBe(83);
  });

  it('знакови стойности и корекции на горивото', () => {
    // STFT = A*100/128 - 100; A = 0x80 → 0 %
    const trim = sig({ mul: 100, div: 128, add: -100 });
    expect(decodeSignal(Uint8Array.from([0x80]), trim)).toBe(0);
    expect(decodeSignal(Uint8Array.from([0xff]), sig({ sign: true }))).toBe(-1);
  });

  it('encode/decode са обратни', () => {
    const s = sig({ bix: 4, len: 12, div: 10, add: -40 });
    const b = new Uint8Array(3);
    encodeSignal(b, s, 87.5);
    expect(decodeSignal(b, s)).toBe(87.5);
  });

  it('nullmax дава null', () => {
    expect(decodeSignal(Uint8Array.from([0xff, 0xff, 0xff]), sig({ len: 24, nullmax: 16777215 }))).toBeNull();
  });
});

describe('isotp', () => {
  it('единичен кадър със заглавие', () => {
    const r = parseElmResponse('7E804410C1AF8\r\r');
    expect([...r.byHeader.get('7E8')!]).toEqual([0x41, 0x0c, 0x1a, 0xf8]);
  });

  it('многокадров отговор', () => {
    const text = ['7E9100A618211223344', '7E92155667788000000'].join('\r');
    const r = parseElmResponse(text);
    expect([...r.byHeader.get('7E9')!]).toEqual([0x61, 0x82, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]);
  });

  it('грешки и отрицателни отговори', () => {
    expect(parseElmResponse('NO DATA').error).toBe('NO DATA');
    const neg = extractServiceData(Uint8Array.from([0x7f, 0x21, 0x31]), '2182');
    expect(neg.ok).toBe(false);
    expect(neg.nrc).toBe(0x31);
    const pos = extractServiceData(Uint8Array.from([0x61, 0x82, 1, 2]), '2182');
    expect([...pos.data!]).toEqual([1, 2]);
  });
});

describe('ElmClient + симулатор', () => {
  it('инициализира се и чете 21 01 и ATF', async () => {
    const t = new SimulatorTransport(DEFAULT_PROFILE, { speedup: 600, supportCandidates: true });
    await t.connect();
    const elm = new ElmClient(t);
    const info = await elm.init('6');
    expect(info.id).toContain('ELM327');
    const cmd2101 = DEFAULT_PROFILE.commands.find((c) => c.id === '7E0.2101')!;
    const res = await elm.query(cmd2101);
    expect(res.ok).toBe(true);
    const coolant = cmd2101.signals.find((s) => s.id === 'RX_COOLANT_TEMP')!;
    const v = decodeSignal(res.data!, coolant)!;
    expect(v).toBeGreaterThan(15);
    expect(v).toBeLessThan(100);
    const atf = DEFAULT_PROFILE.commands.find((c) => c.id === '7E1.2182')!;
    expect((await elm.query(atf)).ok).toBe(true);
  });

  it('Poller изключва командите без отговор', async () => {
    const t = new SimulatorTransport(DEFAULT_PROFILE, { speedup: 60, supportCandidates: false });
    await t.connect();
    const elm = new ElmClient(t);
    await elm.init('6');
    const got: Reading[] = [];
    const states: Record<string, string> = {};
    const only = new Set(['7E0.2101', '750.2130']);
    const p = new Poller(elm, { ...DEFAULT_PROFILE, commands: DEFAULT_PROFILE.commands.filter((c) => only.has(c.id)) }, {
      onReadings: (r) => got.push(...r),
      onCommandState: (id, s) => (states[id] = s),
    });
    void p.start();
    await new Promise((r) => setTimeout(r, 900));
    p.stop();
    expect(got.some((r) => r.signalId === 'RX_ENGINE_SPEED')).toBe(true);
    expect(states['750.2130']).toBe('unsupported');
  }, 5000);
});

describe('сравнения по километри', () => {
  const mk = (odoEnd: number, mean: number): SessionSummary => ({
    id: String(odoEnd), profileId: 'p', startedAt: odoEnd, endedAt: odoEnd, odoEnd, distanceKm: 30,
    all: {}, warm: { ATF: { count: 100, mean, min: mean - 5, max: mean + 5, p95: mean + 4 } },
  });

  it('открива аномалия спрямо последните 5000 км', () => {
    const hist = [mk(10000, 80), mk(11000, 81), mk(12000, 79.5), mk(13000, 80.5)];
    const ws = windowStats(hist, 'ATF', 14000, 5000)!;
    expect(ws.sessions).toBe(4);
    const acc = new StatsAccumulator();
    for (let i = 0; i < 50; i++) acc.add(92);
    expect(compare(acc.result()!, ws).verdict).toBe('anomaly');
    const ok = new StatsAccumulator();
    ok.add(80.2);
    expect(compare(ok.result()!, ws).verdict).toBe('ok');
  });

  it('без достатъчно история не дава оценка', () => {
    expect(compare(undefined, null).verdict).toBe('no-history');
  });
});

import { errorText } from './errors';
import { normalizeUuid } from './transport/bleCandidates';

describe('грешки и UUID-и', () => {
  it('errorText никога не връща „undefined“', () => {
    expect(errorText(undefined)).not.toContain('undefined');
    expect(errorText('User cancelled')).toBe('User cancelled');
    expect(errorText({ name: 'NotFoundError', message: 'x' })).toBe('NotFoundError: x');
    expect(errorText({ foo: 1 })).toBe('{"foo":1}');
    expect(errorText({})).toBe('[object Object]');
  });
  it('normalizeUuid дава пълен текстов UUID', () => {
    expect(normalizeUuid('FFF0')).toBe('0000fff0-0000-1000-8000-00805f9b34fb');
    expect(normalizeUuid('0x18F0')).toBe('000018f0-0000-1000-8000-00805f9b34fb');
    expect(normalizeUuid('E7810A71-73AE-499D-8C15-FAA9AEF0C3F2')).toBe('e7810a71-73ae-499d-8c15-faa9aef0c3f2');
  });
});

describe('устойчивост при забавени отговори', () => {
  /** Фалшив адаптер: на „SLOW“ отговаря след 300 мс, на всичко друго — след 250 мс. */
  class LaggyTransport {
    name = 'laggy';
    private cbs: ((s: string) => void)[] = [];
    async connect() {}
    async disconnect() {}
    onDisconnect() {}
    onData(cb: (s: string) => void) {
      this.cbs.push(cb);
    }
    async write(text: string) {
      const cmd = text.trim();
      const reply = `${cmd}-OK\r\r>`;
      setTimeout(() => this.cbs.forEach((cb) => cb(reply)), cmd === 'SLOW' ? 300 : 250);
    }
  }

  it('закъснял отговор не се взима за отговор на следващата команда', async () => {
    const elm = new ElmClient(new LaggyTransport() as never);
    await expect(elm.send('SLOW', 100)).rejects.toThrow();
    expect(await elm.send('NEXT')).toBe('NEXT-OK');
    expect(await elm.send('THIRD')).toBe('THIRD-OK');
  });
});

describe('увиснал запис към адаптера', () => {
  it('командата изтича, вместо да блокира всичко', async () => {
    let hang = true;
    let onData: (s: string) => void = () => {};
    const t: Transport = {
      name: 'test',
      connect: async () => {},
      disconnect: async () => {},
      write: () => {
        if (hang) return new Promise<void>(() => {}); // никога не приключва
        setTimeout(() => onData(`OK\r\r>`), 5);
        return Promise.resolve();
      },
      onData: (cb) => (onData = cb),
      onDisconnect: () => {},
    };
    const elm = new ElmClient(t);
    await expect(elm.send('ATI', 150)).rejects.toThrow();
    hang = false;
    elm.reset();
    await expect(elm.send('ATE0', 500)).resolves.toBe('OK');
  });
});


describe('плочка „Навън“ — поледица', () => {
  it('е червена под 3 °C и нормална от 3 °C нагоре', async () => {
    const { outOfLimits } = await import('../ui/format');
    for (const id of ['ambient', 'RX_AAT_7C4', 'AAT', 'RX_ADJUSTED_AMBIENT_T']) {
      expect(outOfLimits(id, 2.9)).toBe(true);
      expect(outOfLimits(id, -5)).toBe(true);
      expect(outOfLimits(id, 3)).toBe(false);
      expect(outOfLimits(id, 15)).toBe(false);
    }
  });
});

describe('нива на плочките — зелено / жълто / червено', () => {
  it('двигател: до 90 °C норма, над 90 внимание, над 105 червено', async () => {
    const { limitLevel, levelNote } = await import('../ui/format');
    for (const id of ['coolant', 'RX_COOLANT_TEMP', 'ECT']) {
      expect(limitLevel(id, 85)).toBe('ok');
      expect(limitLevel(id, 90)).toBe('ok');
      expect(limitLevel(id, 90.5)).toBe('warn');
      expect(limitLevel(id, 104)).toBe('warn');
      expect(limitLevel(id, 106)).toBe('bad');
    }
    expect(levelNote('coolant', 85, 'ok')).toBe('норма');
    expect(levelNote('coolant', 92, 'warn')).toBe('▲ над 90');
  });

  it('корекция на горивото: ±10 норма, ±10–15 внимание, над ±15 червено', async () => {
    const { limitLevel } = await import('../ui/format');
    for (const id of ['trim', 'SYN_TRIM_B1']) {
      expect(limitLevel(id, 4)).toBe('ok');
      expect(limitLevel(id, -9.9)).toBe('ok');
      expect(limitLevel(id, 12)).toBe('warn');
      expect(limitLevel(id, -12)).toBe('warn');
      expect(limitLevel(id, 16)).toBe('bad');
    }
  });

  it('показател без граници няма ниво', async () => {
    const { limitLevel } = await import('../ui/format');
    expect(limitLevel('speed', 120)).toBeUndefined();
  });
});

describe('масло — по-строги граници', () => {
  it('до 100 °C норма, над 100 внимание, над 110 червено', async () => {
    const { limitLevel } = await import('../ui/format');
    for (const id of ['oil', 'RX_EOT_V2', 'RX_VVTOT']) {
      expect(limitLevel(id, 70)).toBe('ok');
      expect(limitLevel(id, 100)).toBe('ok');
      expect(limitLevel(id, 101)).toBe('warn');
      expect(limitLevel(id, 111)).toBe('bad');
    }
  });
});

describe('скоростна кутия — по-строго жълто', () => {
  it('до 95 °C норма, над 95 внимание, над 110 червено', async () => {
    const { limitLevel } = await import('../ui/format');
    for (const id of ['atf', 'TOYOTA_ATF_T_V_10_7E1', 'TOYOTA_ATF_T_V_14_7E1', 'TOYOTA_ATF_T_V_21_7E1']) {
      expect(limitLevel(id, 80)).toBe('ok');
      expect(limitLevel(id, 95)).toBe('ok');
      expect(limitLevel(id, 96)).toBe('warn');
      expect(limitLevel(id, 111)).toBe('bad');
    }
  });
});

describe('корекции на горивото — кратка и дълга отделно', () => {
  it('дълга: до ±5 норма, до ±10 внимание, над ±10 червено', async () => {
    const { limitLevel } = await import('../ui/format');
    for (const id of ['ltft1', 'ltft2', 'LONGFT1', 'LONGFT2', 'RX_LONG_FT_B1S1']) {
      expect(limitLevel(id, 3)).toBe('ok');
      expect(limitLevel(id, -5)).toBe('ok');
      expect(limitLevel(id, 7)).toBe('warn');
      expect(limitLevel(id, -8)).toBe('warn');
      expect(limitLevel(id, 11)).toBe('bad');
    }
  });

  it('кратка: до ±10 норма, до ±25 внимание, над ±25 червено', async () => {
    const { limitLevel } = await import('../ui/format');
    for (const id of ['stft1', 'stft2', 'SHRTFT1', 'SHRTFT2', 'RX_SHORT_FT_B1S1']) {
      expect(limitLevel(id, -9)).toBe('ok');
      expect(limitLevel(id, 15)).toBe('warn');
      expect(limitLevel(id, -26)).toBe('bad');
    }
  });

  it('на студен двигател (под 75 °C) корекцията не се оценява', async () => {
    const { tileStatus } = await import('../ui/dash');
    const tile = { id: 'ltft1', label: 'x', sourceId: 'LONGFT1', value: 12 };
    expect(tileStatus(tile, 60)).toEqual({ note: 'загрява' });
    expect(tileStatus(tile, 85).level).toBe('bad');
    expect(tileStatus({ ...tile, value: 2 }, 85)).toEqual({ level: 'ok', note: 'норма' });
  });

  it('старата плочка „Корекция гориво“ се заменя с кратка и дълга', async () => {
    const { migrateTiles } = await import('../ui/dash');
    expect(migrateTiles(['speed', 'trim', 'cabin'], 12)).toEqual(['speed', 'stft1', 'ltft1', 'cabin']);
    const done = ['speed', 'stft1'];
    expect(migrateTiles(done, 12)).toBe(done);
  });
});

describe('четене с предимство за таблото', () => {
  /** Адаптер, който отговаря веднага; `dead` са блоковете/командите без отговор. */
  const run = async (tiles: string[], cycles: number, dead = new Set<string>()) => {
    const { tileSources } = await import('./signals');
    const { encodeSignal, payloadLength } = await import('./decoder');
    const asked: string[] = [];
    let left = Infinity;
    const elm = {
      query: async (c: (typeof DEFAULT_PROFILE.commands)[number]) => {
        await Promise.resolve();
        asked.push(c.id);
        if (asked.length >= left) p.stop();
        if (dead.has(c.id)) return { ok: false, error: 'NO DATA' };
        const data = new Uint8Array(payloadLength(c.signals));
        for (const s of c.signals) encodeSignal(data, s, Math.max(s.min ?? 0, 0) + 1);
        return { ok: true, data };
      },
      reset: () => undefined,
      init: async () => ({ id: '', voltage: '' }),
    };
    const p = new Poller(elm as never, DEFAULT_PROFILE, { onReadings: () => undefined });
    p.setWanted(tileSources(tiles));
    left = cycles * 6;
    await p.start();
    const count = (id: string) => asked.filter((x) => x === id).length;
    return { asked, count, p };
  };

  it('маслото и корекциите се четат многократно по-често, а бързите — на всеки цикъл', async () => {
    const { DASH_DEFAULT } = await import('./signals');
    const { count } = await run(DASH_DEFAULT, 120);
    expect(count('7E0.010D')).toBeGreaterThanOrEqual(119);
    expect(count('7E0.2151')).toBeGreaterThan(35); // преди: 10
    expect(count('7E0.2103')).toBeGreaterThan(35);
    expect(count('7C4.2121')).toBeGreaterThan(12); // купе; преди: 1–2
    expect(count('7C4.2122')).toBeGreaterThan(12); // навън
  });

  it('останалите показатели пак се обхождат, за да има история', async () => {
    const { DASH_DEFAULT } = await import('./signals');
    const { asked } = await run(DASH_DEFAULT, 160);
    expect(new Set(asked).size).toBe(DEFAULT_PROFILE.commands.length);
  });

  it('ако източникът мълчи, плочката минава на следващия', async () => {
    const { p, count } = await run(['speed', 'ambient'], 60, new Set(['7C4.2122']));
    expect(p.priorityCommands().map((c) => c.id)).toEqual(['7E0.0146']);
    expect(count('7E0.0146')).toBeGreaterThan(30);
  });

  it('показател от бърза заявка не заема място', async () => {
    const { p } = await run(['speed', 'rpm', 'coolant', 'voltage', 'fuelL100'], 5);
    expect(p.priorityCommands()).toEqual([]);
  });
});

describe('числата на таблото', () => {
  it('ширината не се сменя: „14,0“, а не „14“; корекциите са със знак', async () => {
    const { fmtDash, scalePct } = await import('../ui/dash');
    const t = (id: string, value: number, unit: string) => fmtDash({ id, label: '', sourceId: id, value, sig: { id, unit } as never });
    expect(t('voltage', 14, 'volts')).toBe('14,0');
    expect(t('stft1', 2.34, 'percent')).toBe('+2,3');
    expect(t('ltft1', -0.8, 'percent')).toBe('−0,8');
    expect(t('ltft1', -0.01, 'percent')).toBe('0,0');
    expect(t('atf', 97.4, 'celsius')).toBe('97');
    expect(t('atf', -0.3, 'celsius')).toBe('0');
    expect(t('rpm', 2284, 'rpm')).toBe('2280');
    expect(scalePct(130, [40, 120])).toBe(100);
    expect(scalePct(80, [40, 120])).toBe(50);
  });

  it('кутията не прескача между два източника, но минава на втория, ако първият спре', async () => {
    const { resolveTile } = await import('../ui/dash');
    const at = (a: number, b: number) =>
      resolveTile('atf', { TOYOTA_ATF_T_V_10_7E1: { t: a, signalId: '', value: 80 }, TOYOTA_ATF_T_V_14_7E1: { t: b, signalId: '', value: 60 } }, new Map()).value;
    expect(at(10_000, 10_200)).toBe(80);
    expect(at(10_000, 16_000)).toBe(60);
  });
});
