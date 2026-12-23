import { useCallback, useEffect, useRef, useState } from 'react';
import { ElmClient } from './elm327';
import { Poller } from './poller';
import { SyntheticCalculator } from './synthetic';
import { DASH_DEFAULT, DEFAULT_PROFILE, TILES_KEY, tileSources } from './signals';
import type { CommandState, Reading } from './types';
import type { Transport } from './transport/Transport';
import { WebBluetoothTransport } from './transport/WebBluetoothTransport';
import { SimulatorTransport } from './transport/SimulatorTransport';
import { SessionRecorder } from '../data/recorder';
import { getSetting } from '../data/db';
import type { SessionSummary } from '../data/stats';
import { errorText } from './errors';
import { Reconnector } from './reconnect';

export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
const HISTORY_POINTS = 300;
/** Толкова опитваме да върнем връзката (при видим екран), после приключваме пътуването. */
const GIVE_UP_MS = 5 * 60_000;
/** По-дълга пауза в данните значи ново пътуване. */
const NEW_TRIP_GAP_MS = 60 * 60_000;
/** Адаптерът не праща нищо толкова време → нова връзка. Рестартът в Poller е преди това. */
const SILENCE_MS = 15_000;
/** Същото веднага след връщане от друго приложение. */
const RESUME_SILENCE_MS = 6000;

interface Trip {
  recorder: SessionRecorder;
  synth: SyntheticCalculator;
}

async function newTrip(profileId: string): Promise<Trip> {
  const recorder = new SessionRecorder(profileId);
  const odoBase = await getSetting<number | null>('odoBase', null);
  if (odoBase) recorder.odoStart = odoBase;
  return { recorder, synth: new SyntheticCalculator() };
}

/** Прехвърля пътя и километража в записа преди обобщение. */
function syncTrip({ recorder, synth }: Trip): void {
  recorder.distanceKm = synth.distanceKm;
  const odo = synth.odometer();
  if (odo !== undefined) recorder.odoEnd = odo;
}

async function requestWakeLock(): Promise<WakeLockSentinel | null> {
  try {
    if ('wakeLock' in navigator) return await navigator.wakeLock.request('screen');
  } catch {
    /* не се поддържа или е отказано */
  }
  return null;
}

export function useObd() {
  const [status, setStatus] = useState<ConnStatus>('idle');
  const [error, setError] = useState<string>('');
  const [adapter, setAdapter] = useState<{ id: string; voltage: string; transport: string } | null>(null);
  const [values, setValues] = useState<Record<string, Reading>>({});
  const [cmdStates, setCmdStates] = useState<Record<string, CommandState>>({});
  const [rps, setRps] = useState(0);
  const [wakeLock, setWakeLock] = useState<boolean | null>(null);
  const [lastSummary, setLastSummary] = useState<SessionSummary | null>(null);
  const [log, setLog] = useState<string[]>([]);

  // Часовник за „остарели“ стойности: екранът трябва да се обновява и когато данните спрат.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const lastDataAt = useRef(0);

  const history = useRef(new Map<string, number[]>());
  const pending = useRef<Record<string, Reading>>({});
  const refs = useRef<{
    transport?: Transport;
    elm?: ElmClient;
    poller?: Poller;
    /** Приключва, когато цикълът на poller-а наистина е спрял. */
    loop?: Promise<void>;
    trip?: Trip;
    reconnector?: Reconnector;
    resumedAt?: number;
    wl?: WakeLockSentinel | null;
  }>({});

  // Обновяваме екрана до 4 пъти в секунда, не при всеки отговор.
  useEffect(() => {
    const id = setInterval(() => {
      if (Object.keys(pending.current).length) {
        const batch = pending.current;
        pending.current = {};
        setValues((v) => ({ ...v, ...batch }));
      }
    }, 250);
    return () => clearInterval(id);
  }, []);

  // Показателите на таблото се четат с предимство; смяната важи веднага.
  const setDashTiles = useCallback((tiles: string[]) => {
    refs.current.poller?.setWanted(tileSources(tiles));
  }, []);

  const addLog = useCallback((line: string) => {
    setLog((l) => [...l.slice(-199), `${new Date().toLocaleTimeString('bg-BG')} ${line}`]);
  }, []);

  const finishTrip = useCallback(
    async (trip: Trip, endedAt?: number) => {
      const s = await trip.recorder.finish(endedAt);
      setLastSummary(s);
      addLog(`Сесията е записана: ${s.distanceKm} км, ${Object.keys(s.all).length} показателя`);
    },
    [addLog],
  );

  const stop = useCallback(
    async (endedAt?: number) => {
      const r = refs.current;
      if (!r.transport) return;
      refs.current = {};
      r.reconnector?.cancel();
      r.poller?.stop();
      if (r.trip) {
        syncTrip(r.trip);
        await finishTrip(r.trip, endedAt);
      }
      try {
        await r.wl?.release();
      } catch {
        /* */
      }
      await r.transport.disconnect().catch(() => undefined);
      setStatus('idle');
      setAdapter(null);
    },
    [finishTrip],
  );

  /** Връзката я няма: пътуването остава отворено, а ние опитваме да се върнем към същия адаптер. */
  const recover = useCallback(
    async (reason: string) => {
      const r = refs.current;
      const { transport, elm, poller, trip } = r;
      if (!transport || !elm || !poller || r.reconnector) return;
      addLog(reason);
      if (!transport.reconnect) return stop();

      setStatus('reconnecting');
      const lostAt = Date.now();
      const reconnector = new Reconnector({
        attempt: async () => {
          await transport.reconnect!();
          elm.reset(true);
          await elm.init(DEFAULT_PROFILE.protocol, true);
          if (transport.isConnected?.() === false) throw new Error('Връзката пак прекъсна');
        },
        isVisible: () => document.visibilityState === 'visible',
        giveUpMs: GIVE_UP_MS,
        onFail: (e, n) => {
          if (n <= 3 || n % 10 === 0) addLog(`Опит ${n}: ${errorText(e)}`);
        },
      });
      r.reconnector = reconnector;
      poller.stop();
      elm.reset();
      if (trip) {
        syncTrip(trip);
        void trip.recorder.checkpoint().catch((e) => addLog(`Записът не мина: ${errorText(e)}`));
      }
      await r.loop; // два цикъла едновременно биха си разменили отговорите
      const result = await reconnector.run();
      if (refs.current !== r) return; // спряно от нас междувременно
      r.reconnector = undefined;
      if (result === 'ok') {
        addLog(`Връзката е възстановена след ${Math.round((Date.now() - lostAt) / 1000)} с`);
        r.resumedAt = Date.now();
        r.loop = poller.start();
        setStatus('connected');
      } else {
        addLog('Адаптерът не се върна — приключвам пътуването');
        await stop(lastDataAt.current);
        setError('Адаптерът не отговаря. Пътуването е записано.');
      }
    },
    [addLog, stop],
  );

  const start = useCallback(
    async (mode: 'ble' | 'demo') => {
      setError('');
      setStatus('connecting');
      setValues({});
      setCmdStates({});
      history.current.clear();
      lastDataAt.current = Date.now();
      try {
        const profile = DEFAULT_PROFILE;
        const transport: Transport =
          mode === 'demo' ? new SimulatorTransport(profile, { speedup: 8, supportCandidates: true }) : new WebBluetoothTransport({ log: addLog });
        await transport.connect();
        transport.onDisconnect(() => {
          if (refs.current.transport !== transport) return; // спряно от нас
          void recover('Връзката с адаптера прекъсна — връщам я');
        });
        const elm = new ElmClient(transport);
        const info = await elm.init(profile.protocol);
        setAdapter({ ...info, transport: transport.name });
        addLog(`Свързан: ${info.id || 'ELM327'} · ${info.voltage}`);

        const r: typeof refs.current = { transport, elm, trip: await newTrip(profile.id) };
        let splitting = false;
        const poller = new Poller(elm, profile, {
          onReadings: (rs) => {
            // След дълга пауза започва ново пътуване, вместо да се слеят две.
            if (Date.now() - lastDataAt.current > NEW_TRIP_GAP_MS && !splitting) {
              splitting = true;
              const old = r.trip!;
              const endedAt = lastDataAt.current;
              syncTrip(old);
              void newTrip(profile.id).then((t) => {
                r.trip = t;
                lastDataAt.current = Date.now();
                splitting = false;
                addLog('Дълга пауза — започвам ново пътуване');
                return finishTrip(old, endedAt);
              });
            }
            if (splitting) return;
            const { synth, recorder } = r.trip!;
            const extra = synth.push(rs);
            const all = [...rs, ...extra];
            recorder.setCoolant(synth.coolant());
            const odo = synth.odometer();
            if (odo !== undefined && recorder.odoStart === undefined) recorder.odoStart = odo;
            recorder.add(all);
            lastDataAt.current = Date.now();
            for (const r of all) {
              pending.current[r.signalId] = r;
              const h = history.current.get(r.signalId) ?? [];
              h.push(r.value);
              if (h.length > HISTORY_POINTS) h.shift();
              history.current.set(r.signalId, h);
            }
          },
          onCommandState: (id, st, detail) => {
            setCmdStates((s) => ({ ...s, [id]: st }));
            if (st === 'unsupported') addLog(`${id}: не се поддържа ${detail ?? ''}`);
          },
          onStats: (s) => setRps(Math.round(s.requestsPerSec * 10) / 10),
          onError: (e) => addLog(`Грешка: ${errorText(e)}`),
          onLog: addLog,
        });
        poller.setWanted(tileSources(await getSetting<string[]>(TILES_KEY, DASH_DEFAULT)));
        r.poller = poller;
        refs.current = r;
        r.wl = await requestWakeLock();
        setWakeLock(!!r.wl);
        if (refs.current !== r || r.reconnector) return; // прекъсна още докато тръгвахме
        setStatus('connected');
        r.loop = poller.start();
      } catch (e) {
        setStatus('error');
        setError(errorText(e));
        addLog(`Неуспешно свързване: ${errorText(e)}`);
      }
    },
    [addLog, recover, finishTrip],
  );

  // iOS замразява страницата, когато отвориш друго приложение. На излизане записваме
  // дотук; на връщане взимаме екрана и проверяваме връзката веднага.
  useEffect(() => {
    let lastTick = Date.now();
    const onReturn = () => {
      const r = refs.current;
      if (!r.transport) return;
      r.resumedAt = Date.now();
      r.reconnector?.kick();
      if (r.wl && !r.wl.released) return;
      void requestWakeLock().then((wl) => {
        if (refs.current !== r) return void wl?.release();
        r.wl = wl;
        setWakeLock(!!wl);
      });
    };
    const check = () => {
      const now = Date.now();
      // Часовникът е прескочил → страницата е била замразена (събитието невинаги идва).
      if (now - lastTick > 5000) onReturn();
      lastTick = now;
      const r = refs.current;
      if (!r.transport?.reconnect || !r.elm || !r.poller?.isRunning || document.visibilityState !== 'visible') return;
      const resumed = r.resumedAt ?? 0;
      const limit = resumed > r.elm.lastRxAt ? RESUME_SILENCE_MS : SILENCE_MS;
      if (r.transport.isConnected?.() === false) void recover('Връзката я няма — връщам я');
      else if (now - Math.max(r.elm.lastRxAt, resumed) > limit) void recover('Адаптерът мълчи — свързвам се наново');
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        onReturn();
        check();
      } else if (refs.current.trip) {
        syncTrip(refs.current.trip);
        void refs.current.trip.recorder.checkpoint().catch(() => undefined);
      }
    };
    const id = setInterval(check, 1000);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [recover]);

  return {
    status,
    /** Има пътуване в ход, дори връзката да се връща в момента. */
    active: status === 'connected' || status === 'reconnecting',
    error,
    adapter,
    demo: refs.current.transport instanceof SimulatorTransport,
    values,
    history: history.current,
    cmdStates,
    rps,
    wakeLock,
    lastSummary,
    log,
    now,
    lastDataAt: lastDataAt.current,
    start,
    stop,
    setDashTiles,
    profile: DEFAULT_PROFILE,
  };
}

export type ObdApi = ReturnType<typeof useObd>;
