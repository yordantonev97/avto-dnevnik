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
  /** След изтекло време отговорът на старата команда може да дойде късно — трябва да го изчакаме. */
  private stale = false;
  private staleWaiter?: () => void;
  /** Сменя се при reset — команда отпреди него вече не бива да се праща. */
  private epoch = 0;
  /** Кога адаптерът последно е пратил нещо, дори „NO DATA“. */
  lastRxAt = Date.now();
  log: (dir: '>' | '<', text: string) => void = () => {};

  constructor(private transport: Transport) {
    transport.onData((chunk) => this.onChunk(chunk));
  }

  private onChunk(chunk: string) {
    this.lastRxAt = Date.now();
    this.buffer += chunk;
    const idx = this.buffer.indexOf('>');
    if (idx >= 0 && !this.waiter) {
      // Закъснял отговор на команда, за която вече сме се отказали — изхвърляме го.
      this.buffer = this.buffer.slice(idx + 1);
      this.stale = false;
      this.staleWaiter?.();
      return;
    }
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
    const epoch = this.epoch;
    const run = async () => {
      if (epoch !== this.epoch) throw new Error('Рестарт на връзката');
      if (this.stale) await this.waitStale(1500);
      if (epoch !== this.epoch) throw new Error('Рестарт на връзката');
      this.buffer = '';
      const p = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiter = undefined;
          this.stale = true;
          reject(new Error(`Няма отговор на ${cmd}`));
        }, timeoutMs);
        this.waiter = { resolve, reject, timer };
      });
      this.log('>', cmd);
      // Записът също може да увисне (Bluefy понякога не връща отговор) —
      // затова чакаме и него най-много до изтичане на времето за командата.
      const w = this.transport.write(cmd + '\r');
      w.catch(() => undefined);
      p.catch(() => undefined);
      try {
        await Promise.race([w, p]);
      } catch (e) {
        if (this.waiter) {
          clearTimeout(this.waiter.timer);
          this.waiter = undefined;
          this.stale = true;
        }
        throw e;
      }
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

  /**
   * Аварийно: прекъсва чакащата команда и изчиства опашката, за да тръгне всичко наново.
   * Отговорът на прекъснатата команда още може да дойде — следващата го изчаква, иначе всички
   * отговори се изместват с един. При нова връзка (`fresh`) стар отговор няма как да дойде.
   */
  reset(fresh = false): void {
    this.epoch++;
    const w = this.waiter;
    const late = !fresh && (!!w || this.stale);
    this.waiter = undefined;
    if (w) {
      clearTimeout(w.timer);
      w.reject(new Error('Рестарт на връзката'));
    }
    this.queue = Promise.resolve();
    this.buffer = '';
    this.staleWaiter?.();
    this.stale = late;
    this.currentHeader = '';
    this.currentRx = '';
  }

  /** Изчаква закъснелия отговор (до `ms`), за да не го вземем за отговор на следващата команда. */
  private waitStale(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.staleWaiter = undefined;
        this.stale = false;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.staleWaiter = done;
    });
  }

  /** Стандартна инициализация. `warm` — бърз рестарт (ATWS) при забиване по време на път. */
  async init(protocol = '6', warm = false): Promise<{ id: string; voltage: string }> {
    this.fcmMode = false;
    const id = await this.send(warm ? 'ATWS' : 'ATZ', 4000).catch(() => '');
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
    const res = extractServiceData(payload, cmd.cmd);
    // Отговор на друга заявка: нашият още пътува. Изчакваме го, за да се изравним.
    if (res.mismatch) this.stale = true;
    return res;
  }
}
