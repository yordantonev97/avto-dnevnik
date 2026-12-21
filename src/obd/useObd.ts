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

export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'error';
const HISTORY_POINTS = 300;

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
    poller?: Poller;
    recorder?: SessionRecorder;
    synth?: SyntheticCalculator;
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

  const stop = useCallback(async () => {
    const r = refs.current;
    if (!r.transport) return;
    refs.current = {};
    r.poller?.stop();
    if (r.recorder && r.synth) {
      r.recorder.distanceKm = r.synth.distanceKm;
      const odo = r.synth.odometer();
      if (odo !== undefined) r.recorder.odoEnd = odo;
      const s = await r.recorder.finish();
      setLastSummary(s);
      addLog(`Сесията е записана: ${s.distanceKm} км, ${Object.keys(s.all).length} показателя`);
    }
    try {
      await r.wl?.release();
    } catch {
      /* */
    }
    await r.transport.disconnect().catch(() => undefined);
    setStatus('idle');
    setAdapter(null);
  }, [addLog]);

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
          addLog('Връзката с адаптера прекъсна');
          void stop();
        });
        const elm = new ElmClient(transport);
        const info = await elm.init(profile.protocol);
        setAdapter({ ...info, transport: transport.name });
        addLog(`Свързан: ${info.id || 'ELM327'} · ${info.voltage}`);

        const synth = new SyntheticCalculator();
        const recorder = new SessionRecorder(profile.id);
        const odoBase = await getSetting<number | null>('odoBase', null);
        if (odoBase) recorder.odoStart = odoBase;

        const poller = new Poller(elm, profile, {
          onReadings: (rs) => {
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
        refs.current = { transport, poller, recorder, synth };
        refs.current.wl = await requestWakeLock();
        setWakeLock(!!refs.current.wl);
        setStatus('connected');
        void poller.start();
      } catch (e) {
        setStatus('error');
        setError(errorText(e));
        addLog(`Неуспешно свързване: ${errorText(e)}`);
      }
    },
    [addLog, stop],
  );

  // iOS освобождава заключването на екрана, когато страницата се скрие — взимаме го отново.
  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState === 'visible' && refs.current.poller?.isRunning) {
        refs.current.wl = await requestWakeLock();
        setWakeLock(!!refs.current.wl);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  return {
    status,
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
