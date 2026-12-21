import type { Transport } from './Transport';
import type { CommandDef, VehicleProfile } from '../types';
import { encodeSignal, payloadLength } from '../decoder';

/**
 * Симулира ELM327, вързан към Lexus RX350: отговаря на AT командите и на
 * заявките от профила с правдоподобни стойности (загряване, шофиране в града).
 * Служи за демо режим и за тестове, докато адаптерът пристигне.
 */
export class SimulatorTransport implements Transport {
  readonly name = 'Симулатор';
  private dataCbs: ((s: string) => void)[] = [];
  private discCbs: (() => void)[] = [];
  private header = '7DF';
  private rx = '';
  private t0 = Date.now();
  private byKey = new Map<string, CommandDef>();
  odometerKm = 128_450;

  constructor(profile: VehicleProfile, private opts: { speedup?: number; supportCandidates?: boolean } = {}) {
    for (const c of profile.commands) this.byKey.set(`${c.hdr}.${c.cmd}`, c);
  }

  async connect(): Promise<void> {
    this.t0 = Date.now();
  }

  async disconnect(): Promise<void> {
    this.discCbs.forEach((cb) => cb());
  }

  onData(cb: (chunk: string) => void): void {
    this.dataCbs.push(cb);
  }

  onDisconnect(cb: () => void): void {
    this.discCbs.push(cb);
  }

  async write(text: string): Promise<void> {
    const cmd = text.replace(/\s|\r/g, '').toUpperCase();
    const reply = this.handle(cmd);
    // Малко закъснение, като при истинския адаптер, и отговор на парчета.
    await new Promise((r) => setTimeout(r, 15 + Math.random() * 20));
    const out = reply + '\r\r>';
    for (let i = 0; i < out.length; i += 20) {
      const part = out.slice(i, i + 20);
      this.dataCbs.forEach((cb) => cb(part));
    }
  }

  /** Физическо състояние на колата в момента t (секунди от старта). */
  state(): Record<string, number> {
    const t = ((Date.now() - this.t0) / 1000) * (this.opts.speedup ?? 1);
    const warm = 1 - Math.exp(-t / 420);
    const cycle = Math.max(0, Math.sin(t / 25));
    const speed = Math.round(cycle * 62 + (Math.sin(t / 7) > 0.6 ? 8 : 0));
    const rpm = speed > 0 ? 900 + speed * 32 + Math.sin(t) * 120 : 650 + Math.sin(t) * 15;
    const coolant = 20 + warm * 68 + Math.sin(t / 50) * 1.5;
    const atf = 20 + (1 - Math.exp(-t / 900)) * 62;
    const maf = 2.6 + (rpm / 1000) * 3.2 + cycle * 9;
    return {
      speed,
      rpm,
      coolant,
      atf,
      maf,
      load: 18 + cycle * 30,
      stft: Math.sin(t / 3) * 3,
      ltft: 2.3,
      voltage: 14.1 + Math.sin(t / 30) * 0.15,
      oil: 20 + (1 - Math.exp(-t / 600)) * 75,
      iat: 22 + cycle * 6,
      odo: this.odometerKm + Math.floor(t / 60),
    };
  }

  private valueFor(id: string, s: Record<string, number>): number | undefined {
    const map: Record<string, number> = {
      RX_ENGINE_SPEED: s.rpm, RPM: s.rpm,
      RX_VEHICLE_SPEED: s.speed, VSS: s.speed,
      RX_COOLANT_TEMP: s.coolant, ECT: s.coolant,
      RX_BATTERY_VOLTAGE: s.voltage, VPWR: s.voltage,
      RX_MAF: s.maf, MAF: s.maf,
      RX_CALCULATED_LOAD_7E0: s.load, LOAD_PCT: s.load,
      RX_SHORT_FT_B1S1: s.stft, SHRTFT1: s.stft, SHRTFT2: s.stft * 0.8,
      RX_LONG_FT_B1S1: s.ltft, LONGFT1: s.ltft, LONGFT2: s.ltft + 0.8,
      RX_EOT_V2: s.oil, RX_VVTOT: s.oil,
      TOYOTA_ATF_T_V_10_7E1: s.atf, TOYOTA_ATF_T_V_11: s.atf + 4,
      TOYOTA_ATF_T_V_14_7E1: s.atf, TOYOTA_ATF_T_V_21_7E1: s.atf,
      RX_AAT_7C4: 6, AAT: 6, RX_ADJUSTED_AMBIENT_T: 6, RX_CABIN_T: 21,
      TOYOTA_ODO: s.odo,
      IAT: s.iat,
    };
    return map[id];
  }

  private frame(rax: string, payload: number[]): string {
    const hex = (b: number) => b.toString(16).toUpperCase().padStart(2, '0');
    if (payload.length <= 7) {
      return rax + hex(payload.length) + payload.map(hex).join('') + '00'.repeat(7 - payload.length);
    }
    const lines: string[] = [];
    const len = payload.length;
    lines.push(rax + hex(0x10 | (len >> 8)) + hex(len & 0xff) + payload.slice(0, 6).map(hex).join(''));
    let seq = 1;
    for (let i = 6; i < len; i += 7) {
      const chunk = payload.slice(i, i + 7);
      lines.push(rax + hex(0x20 | (seq & 0x0f)) + chunk.map(hex).join('') + '00'.repeat(7 - chunk.length));
      seq++;
    }
    return lines.join('\r');
  }

  private handle(cmd: string): string {
    if (cmd.startsWith('AT')) {
      if (cmd === 'ATZ') return 'ELM327 v2.3';
      if (cmd === 'ATI') return 'ELM327 v2.3';
      if (cmd === 'ATRV') return this.state().voltage.toFixed(1) + 'V';
      if (cmd === 'ATDPN') return 'A6';
      if (cmd.startsWith('ATSH')) this.header = cmd.slice(4);
      if (cmd.startsWith('ATCRA')) this.rx = cmd.slice(5);
      return 'OK';
    }
    const def = this.byKey.get(`${this.header}.${cmd}`);
    const rax = this.rx || (def?.rax ?? '7E8');
    if (!def || (def.status === 'candidate' && !this.opts.supportCandidates && !def.id.startsWith('7E1'))) {
      return 'NO DATA';
    }
    const s = this.state();
    const data = new Uint8Array(payloadLength(def.signals));
    for (const sig of def.signals) {
      const v = this.valueFor(sig.id, s);
      if (v !== undefined) encodeSignal(data, sig, v);
      else if (sig.len === 1) encodeSignal(data, sig, 0);
      else {
        const lo = sig.min ?? 0;
        const hi = Math.min(sig.max ?? 100, lo + 100);
        encodeSignal(data, sig, lo + (hi - lo) * (0.3 + 0.1 * Math.random()));
      }
    }
    const req = cmd.match(/.{2}/g)!.map((h) => parseInt(h, 16));
    const payload = [req[0] + 0x40, ...req.slice(1), ...data];
    return this.frame(rax, payload);
  }
}
