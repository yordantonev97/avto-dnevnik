import type { ElmClient } from './elm327';
import type { CommandDef, CommandState, Reading, VehicleProfile } from './types';
import { decodeSignal } from './decoder';

export interface PollerEvents {
  onReadings(readings: Reading[]): void;
  onCommandState?(id: string, state: CommandState, detail?: string): void;
  onStats?(stats: { requestsPerSec: number; cycle: number }): void;
  onError?(err: Error): void;
  onLog?(msg: string): void;
}

/** Отговори, които значат „този блок наистина не поддържа заявката“. */
const UNSUPPORTED_NRC = new Set([0x11, 0x12, 0x31]);
/** Без нито един отговор на бързите команди толкова време → рестарт на адаптера. */
const WATCHDOG_MS = 6000;
/** Цикълът не е мръднал толкова време (увиснала заявка) → принудително разблокиране. */
const STALL_MS = 10000;

/** Толкова поредни пропуска и плочката минава на друг източник, ако има. */
const SOURCE_MISSES = 3;
/** Колко пъти по-често се чете средна заявка от таблото спрямо бавна (навън, купе). */
const PRIORITY_WEIGHT = { fast: 0, medium: 3, slow: 1 } as const;

/**
 * Всеки цикъл: всички бързи + две места. Без избрани плочки двете места са
 * една средна и една бавна (на ред). С избрани плочки първото място е само за
 * заявките на таблото, а второто обикаля всичко останало за историята.
 * Броят заявки в цикъла е същият, затова скоростта и оборотите не се забавят.
 *
 * Заявките към един и същ блок се пращат една след друга: всяка смяна на
 * блока струва две допълнителни команди към адаптера.
 *
 * Изключване: команда, която никога не е отговорила, се изключва след 3
 * неуспеха (или веднага при „не се поддържа“). Команда, която веднъж е
 * отговорила, НЕ се изключва — моментни грешки при движение са нормални.
 * Ако нищо не отговори 6 с, адаптерът се рестартира (ATWS) без нова връзка.
 */
export class Poller {
  private running = false;
  private cycle = 0;
  private slowIndex = 0;
  private mediumIndex = 0;
  private everOk = new Set<string>();
  private lastOkAt = Date.now();
  /** Последен успех на бърза команда (2101, скорост, ATF) — по тях съдим дали данните текат. */
  private lastFastOkAt = Date.now();
  private everFastOk = false;
  /** Последно приключила заявка (успешна или не) — ако спре, цикълът е увиснал. */
  private lastProgressAt = Date.now();
  private stallTimer?: ReturnType<typeof setInterval>;
  private lastRecoverAt = 0;
  private failures = new Map<string, number>();
  private disabled = new Set<string>();
  private requests = 0;
  private windowStart = Date.now();
  readonly state = new Map<string, CommandState>();
  /** Показатели на таблото: за всеки — алтернативните му сигнали по ред. */
  private wanted: string[][] = [];
  private seen = new Set<string>();
  private misses = new Map<string, number>();
  private credit = new Map<string, number>();
  private background = 0;

  constructor(
    private elm: ElmClient,
    private profile: VehicleProfile,
    private events: PollerEvents,
    private enabled: (cmd: CommandDef) => boolean = () => true,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    // Може да е повторно пускане след прекъсване — паузата не е забиване.
    this.lastProgressAt = this.lastOkAt = this.lastFastOkAt = Date.now();
    // Отделен таймер, който работи дори ако самият цикъл е блокирал на някоя заявка.
    this.stallTimer = setInterval(() => {
      if (this.running && Date.now() - this.lastProgressAt > STALL_MS) {
        this.events.onLog?.(`Връзката увисна (${Math.round((Date.now() - this.lastProgressAt) / 1000)} с) — разблокирам`);
        this.lastProgressAt = Date.now();
        this.elm.reset();
      }
    }, 2000);
    while (this.running) {
      const batch = this.nextBatch();
      for (const cmd of batch) {
        if (!this.running) break;
        await this.run(cmd);
      }
      this.cycle++;
      const now = Date.now();
      if (now - this.windowStart >= 5000) {
        this.events.onStats?.({ requestsPerSec: (this.requests * 1000) / (now - this.windowStart), cycle: this.cycle });
        this.requests = 0;
        this.windowStart = now;
      }
      if (batch.length === 0) await new Promise((r) => setTimeout(r, 500));
      if (this.running) await this.watchdog();
    }
  }

  stop(): void {
    this.running = false;
    if (this.stallTimer) clearInterval(this.stallTimer);
    this.stallTimer = undefined;
  }

  /** Кои показатели се виждат на таблото. Може да се сменя и по време на запис. */
  setWanted(groups: string[][]): void {
    this.wanted = groups;
  }

  private usable(c: CommandDef) {
    return !this.disabled.has(c.id) && this.enabled(c);
  }

  /** Може ли командата да даде този сигнал: още не е пробвана или вече го е давала. */
  private delivers(c: CommandDef, signalId: string): boolean {
    if ((this.misses.get(c.id) ?? 0) >= SOURCE_MISSES) return false;
    return !this.everOk.has(c.id) || this.seen.has(signalId);
  }

  /** Най-малкото заявки извън бързите, които покриват показателите на таблото. */
  priorityCommands(): CommandDef[] {
    const cmds = this.profile.commands.filter((c) => this.usable(c));
    let open = this.wanted
      .map((ids) =>
        ids.flatMap((id) => cmds.filter((c) => c.signals.some((s) => s.id === id) && this.delivers(c, id))),
      )
      .filter((sources) => sources.length && !sources.some((c) => c.tier === 'fast'));
    const out: CommandDef[] = [];
    while (open.length) {
      const all = open.flat();
      const covers = (c: CommandDef) => open.filter((sources) => sources.includes(c)).length;
      const best = all.reduce((a, c) => (covers(c) > covers(a) ? c : a));
      out.push(best);
      open = open.filter((sources) => !sources.includes(best));
    }
    return out;
  }

  /** Редува заявките на таблото плавно според теглото им (средните по-често от бавните). */
  private pickPriority(list: CommandDef[]): CommandDef {
    let total = 0;
    let best = list[0];
    for (const c of list) {
      const w = PRIORITY_WEIGHT[c.tier];
      total += w;
      this.credit.set(c.id, (this.credit.get(c.id) ?? 0) + w);
      if (this.credit.get(c.id)! > this.credit.get(best.id)!) best = c;
    }
    this.credit.set(best.id, this.credit.get(best.id)! - total);
    return best;
  }

  private nextBatch(): CommandDef[] {
    const cmds = this.profile.commands.filter((c) => this.usable(c));
    const priority = this.priorityCommands();
    const rest = cmds.filter((c) => !priority.includes(c));
    const mediumAll = rest.filter((c) => c.tier === 'medium');
    const slowAll = rest.filter((c) => c.tier === 'slow');
    const medium = () => (mediumAll.length ? [mediumAll[this.mediumIndex++ % mediumAll.length]] : []);
    const slow = () => (slowAll.length ? [slowAll[this.slowIndex++ % slowAll.length]] : []);

    const batch = cmds.filter((c) => c.tier === 'fast');
    if (priority.length) {
      batch.push(this.pickPriority(priority));
      const useMedium = slowAll.length === 0 || (mediumAll.length > 0 && this.background++ % 2 === 0);
      batch.push(...(useMedium ? medium() : slow()));
    } else {
      batch.push(...medium(), ...slow());
    }
    const blocks = [...new Set(batch.map((c) => c.hdr))];
    return blocks.flatMap((hdr) => batch.filter((c) => c.hdr === hdr));
  }

  /** Ако дълго нищо не отговаря — бърз рестарт на адаптера, без да губим връзката. */
  private async watchdog(): Promise<void> {
    const now = Date.now();
    // Следим бързите команди: ако само бавните отговарят, таблото пак е замръзнало.
    const last = this.everFastOk ? this.lastFastOkAt : this.lastOkAt;
    if (this.everOk.size === 0 || now - last < WATCHDOG_MS || now - this.lastRecoverAt < 15000) return;
    this.lastRecoverAt = now;
    this.events.onLog?.(`Няма данни ${Math.round((now - last) / 1000)} с — рестартирам адаптера`);
    this.elm.reset();
    try {
      await this.elm.init(this.profile.protocol, true);
      this.events.onLog?.('Адаптерът е рестартиран');
    } catch (e) {
      this.events.onError?.(e as Error);
    }
    this.lastOkAt = Date.now();
    this.lastFastOkAt = Date.now();
  }

  private fail(cmd: CommandDef, detail: string, definitive = false): void {
    this.misses.set(cmd.id, (this.misses.get(cmd.id) ?? 0) + 1);
    if (this.everOk.has(cmd.id)) return; // работила е — не я изключваме
    const n = (this.failures.get(cmd.id) ?? 0) + 1;
    this.failures.set(cmd.id, n);
    if (definitive || n >= 3) {
      this.disabled.add(cmd.id);
      this.state.set(cmd.id, 'unsupported');
      this.events.onCommandState?.(cmd.id, 'unsupported', detail);
    }
  }

  private async run(cmd: CommandDef): Promise<void> {
    try {
      await this.runInner(cmd);
    } finally {
      this.lastProgressAt = Date.now();
    }
  }

  private async runInner(cmd: CommandDef): Promise<void> {
    try {
      this.requests++;
      const res = await this.elm.query(cmd);
      if (!res.ok || !res.data) {
        const definitive = res.nrc !== undefined && UNSUPPORTED_NRC.has(res.nrc);
        this.fail(cmd, res.error ?? (res.nrc !== undefined ? `NRC 0x${res.nrc.toString(16)}` : ''), definitive);
        return;
      }
      this.failures.set(cmd.id, 0);
      this.misses.set(cmd.id, 0);
      this.everOk.add(cmd.id);
      this.lastOkAt = Date.now();
      if (cmd.tier === 'fast') {
        this.lastFastOkAt = this.lastOkAt;
        this.everFastOk = true;
      }
      if (this.state.get(cmd.id) !== 'ok') {
        this.state.set(cmd.id, 'ok');
        this.events.onCommandState?.(cmd.id, 'ok');
      }
      const t = Date.now();
      const readings: Reading[] = [];
      for (const sig of cmd.signals) {
        const v = decodeSignal(res.data, sig);
        if (v !== null && Number.isFinite(v)) {
          readings.push({ t, signalId: sig.id, value: v });
          this.seen.add(sig.id);
        }
      }
      if (readings.length) this.events.onReadings(readings);
    } catch (e) {
      // Изтекло време / прекъсната заявка: броим като неуспех, но не спираме цикъла.
      this.fail(cmd, (e as Error)?.message ?? 'грешка');
      if (!this.everOk.has(cmd.id)) return;
      this.state.set(cmd.id, 'error');
      this.events.onError?.(e as Error);
    }
  }
}
