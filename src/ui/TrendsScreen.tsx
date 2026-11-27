import { useEffect, useMemo, useState } from 'react';
import type { ObdApi } from '../obd/useObd';
import { DEFAULT_TILES, allSignals } from '../obd/signals';
import { listSessions, sessionCsv } from '../data/db';
import { compare, windowStats, type SessionSummary, type Verdict } from '../data/stats';
import { fmtValue, unitLabel } from './format';

const WINDOWS = [1000, 5000, 10000];
const VERDICT: Record<Verdict, string> = {
  ok: 'в нормата',
  watch: 'за наблюдение',
  anomaly: 'аномалия',
  'no-history': 'малко история',
};

export function TrendsScreen({ obd }: { obd: ObdApi }) {
  const signals = useMemo(() => allSignals(obd.profile), [obd.profile]);
  const byId = useMemo(() => new Map(signals.map((s) => [s.id, s])), [signals]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sigId, setSigId] = useState(DEFAULT_TILES[0]);

  useEffect(() => {
    void listSessions().then((s) => setSessions(s.filter((x) => x.profileId === obd.profile.id)));
  }, [obd.lastSummary, obd.profile.id]);

  const withOdo = sessions.filter((s) => s.odoEnd !== undefined);
  const last = withOdo[withOdo.length - 1];
  const history = last ? withOdo.slice(0, -1) : [];
  const sig = byId.get(sigId);
  const available = signals.filter((s) => sessions.some((x) => x.warm[s.id]));

  const download = async (s: SessionSummary) => {
    const csv = await sessionCsv(s.id);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="screen">
      <h1>Тенденции</h1>
      <p className="muted small">Сравнява последното пътуване (при загрял двигател) с предишните 1 000 / 5 000 / 10 000 км.</p>

      <select value={sigId} onChange={(e) => setSigId(e.target.value)}>
        {(available.length ? available : signals.filter((s) => DEFAULT_TILES.includes(s.id))).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      {!last ? (
        <p className="muted">Още няма записани пътувания с километраж. Въведи километража в „Връзка“ и направи първата сесия.</p>
      ) : (
        <>
          <div className="card">
            <div className="row">
              <span>Последно пътуване ({last.odoEnd?.toLocaleString('bg-BG')} км)</span>
              <b>
                {fmtValue(sig, last.warm[sigId]?.mean)} {unitLabel(sig)}
              </b>
            </div>
          </div>
          <table className="cmp">
            <thead>
              <tr>
                <th>Прозорец</th>
                <th>Средно</th>
                <th>95%</th>
                <th>Оценка</th>
              </tr>
            </thead>
            <tbody>
              {WINDOWS.map((w) => {
                const ws = windowStats(history, sigId, last.odoEnd!, w);
                const c = compare(last.warm[sigId], ws);
                return (
                  <tr key={w} className={c.verdict}>
                    <td>{w.toLocaleString('bg-BG')} км</td>
                    <td>{ws ? fmtValue(sig, ws.mean) : '—'}</td>
                    <td>{ws ? fmtValue(sig, ws.p95) : '—'}</td>
                    <td>
                      {VERDICT[c.verdict]}
                      {c.delta !== undefined && ` (${c.delta > 0 ? '+' : ''}${fmtValue(sig, c.delta)})`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      <h2>Пътувания</h2>
      <ul className="sessions">
        {[...sessions].reverse().map((s) => (
          <li key={s.id}>
            <span>
              {new Date(s.startedAt).toLocaleString('bg-BG', { dateStyle: 'short', timeStyle: 'short' })} · {s.distanceKm.toLocaleString('bg-BG')} км
              {s.odoEnd !== undefined && ` · ${s.odoEnd.toLocaleString('bg-BG')} км`}
            </span>
            <button className="ghost small" onClick={() => download(s)}>
              CSV
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">
        Анализът от Claude след всяко пътуване се включва в следващия етап (Firebase + сървърна функция).
      </p>
    </section>
  );
}
