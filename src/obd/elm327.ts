import type { Transport } from './transport/Transport';
import type { CommandDef } from './types';
import { extractServiceData, parseElmResponse, type ServiceResult } from './isotp';

/** Клиент за ELM327/STN: опашка от команди, изчакване на подканата '>' и адресиране на блоковете. */
export class ElmClient {
  private buffer = '';
  private waiter?: { resolve: (s: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
  private queue: Promise<unknown> = Promise.resolve();
  private currentHeader = '';
  private currentRx = '';
  private fcmMode = false;
  log: (dir: '>' | '<', text: string) => void = () => {};

  constructor(private transport: Transport) {
    transport.onData((chunk) => this.onChunk(chunk));
  }

  private onChunk(chunk: string) {
    this.buffer += chunk;
    const idx = this.buffer.indexOf('>');
    if (idx >= 0 && this.waiter) {
      const text = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const w = this.waiter;
      this.waiter = undefined;
      clearTimeout(w.timer);
      w.resolve(text);
    }
  }

  /** Изпраща една команда и връща суровия текстов отговор (без '>' и ехо). */
  send(cmd: string, timeoutMs = 2500): Promise<string> {
    const run = async () => {
      this.buffer = '';
      const p = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiter = undefined;
          reject(new Error(`Няма отговор на ${cmd}`));
        }, timeoutMs);
        this.waiter = { resolve, reject, timer };
      });
      this.log('>', cmd);
      await this.transport.write(cmd + '\r');
      const raw = await p;
      const clean = raw
        .split(/[\r\n]+/)
        .map((l) => l.trim())
        .filter((l) => l && l.replace(/\s/g, '').toUpperCase() !== cmd.replace(/\s/g, '').toUpperCase())
        .join('\n');
      this.log('<', clean);
      return clean;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Стандартна инициализация. Връща описание на адаптера. */
  async init(protocol = '6'): Promise<{ id: string; voltage: string }> {
    const id = await this.send('ATZ', 4000).catch(() => '');
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1', `ATSP${protocol}`]) {
      await this.send(c);
    }
    const voltage = await this.send('ATRV').catch(() => '');
    this.currentHeader = '';
    this.currentRx = '';
    return { id: id.replace(/\s+/g, ' ').trim(), voltage: voltage.trim() };
  }

  /** Насочва заявките към даден блок (напр. 7E1) и приема само неговите отговори (7E9). */
  async setTarget(hdr: string, rax: string, fcm1 = false): Promise<void> {
    if (hdr !== this.currentHeader) {
      await this.send(`ATSH${hdr}`);
      this.currentHeader = hdr;
    }
    if (rax !== this.currentRx) {
      await this.send(`ATCRA${rax}`);
      this.currentRx = rax;
    }
    if (fcm1 && !this.fcmMode) {
      await this.send(`ATFCSH${hdr}`);
      await this.send('ATFCSD300000');
      await this.send('ATFCSM1');
      this.fcmMode = true;
    } else if (!fcm1 && this.fcmMode) {
      await this.send('ATFCSM0');
      this.fcmMode = false;
    }
  }

  /** Изпълнява команда от профила и връща данните след ехото на услугата. */
  async query(cmd: CommandDef): Promise<ServiceResult> {
    await this.setTarget(cmd.hdr, cmd.rax, !!cmd.fcm1);
    const text = await this.send(cmd.cmd, cmd.tmo ? Math.max(2500, cmd.tmo * 4) : 2500);
    const parsed = parseElmResponse(text);
    if (parsed.error) return { ok: false, error: parsed.error };
    const payload = parsed.byHeader.get(cmd.rax) ?? parsed.byHeader.values().next().value;
    if (!payload) return { ok: false, error: 'няма отговор' };
    return extractServiceData(payload, cmd.cmd);
  }
}
