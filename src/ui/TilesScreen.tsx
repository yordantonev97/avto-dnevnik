import { useEffect, useMemo, useState } from 'react';
import type { ObdApi } from '../obd/useObd';
import { DASH_DEFAULT, DASH_ITEMS, LIMIT_NOTES, NO_OK_NOTE, allSignals } from '../obd/signals';
import { getSetting, setSetting } from '../data/db';
import { fmtValue, levelNote, limitLevel, unitLabel, worstLevel } from './format';
import { Sparkline } from './Sparkline';
import { resolveTile, STALE_MS } from './dash';

const MAX_TILES = 10;
const KEY = 'dash.tiles.v2';

export function TilesScreen({ obd }: { obd: ObdApi }) {
  const signals = useMemo(() => allSignals(obd.profile), [obd.profile]);
  const byId = useMemo(() => new Map(signals.map((s) => [s.id, s])), [signals]);
  const [tiles, setTiles] = useState<string[]>(DASH_DEFAULT);
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    void getSetting<string[]>(KEY, DASH_DEFAULT).then(setTiles);
  }, []);

  const save = (next: string[]) => {
    setTiles(next);
    void setSetting(KEY, next);
  };
  const toggle = (id: string) =>
    save(tiles.includes(id) ? tiles.filter((t) => t !== id) : tiles.length < MAX_TILES ? [...tiles, id] : tiles);
  const makeHero = (id: string) => save([id, ...tiles.filter((t) => t !== id)]);

  if (editing) {
    const q = filter.toLowerCase();
    const main = Object.entries(DASH_ITEMS).map(([id, it]) => ({ id, name: it.label, group: it.group }));
    const rest = signals.map((s) => ({ id: s.id, name: s.name, group: s.group, en: s.nameEn }));
    const match = (x: { name: string; group: string; en?: string }) =>
      !q || x.name.toLowerCase().includes(q) || x.group.toLowerCase().includes(q) || (x.en ?? '').toLowerCase().includes(q);
    const row = (x: { id: string; name: string; group: string }) => (
      <li key={x.id}>
        <label>
          <input type="checkbox" checked={tiles.includes(x.id)} onChange={() => toggle(x.id)} />
          <span>{x.name}</span>
          {tiles[0] === x.id ? <small>голяма</small> : tiles.includes(x.id) ? (
            <button className="link" onClick={(e) => { e.preventDefault(); makeHero(x.id); }}>направи голяма</button>
          ) : <small>{x.group}</small>}
        </label>
      </li>
    );
    return (
      <section className="screen">
        <div className="head">
          <h1>Плочки на таблото</h1>
          <button onClick={() => setEditing(false)}>Готово</button>
        </div>
        <p className="muted">
          Избрани {tiles.length} от {MAX_TILES}. Първата е голямата.
        </p>
        <input className="search" placeholder="Търси показател" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <h2>Основни</h2>
        <ul className="pick">{main.filter(match).map(row)}</ul>
        <h2>Всички показатели</h2>
        <ul className="pick">{rest.filter(match).map(row)}</ul>
      </section>
    );
  }

  return (
    <section className="screen dash-screen">
      <div className="head">
        <h1>Табло</h1>
        <button onClick={() => setEditing(true)}>Промени</button>
      </div>
      <div className="dash">
        {tiles.map((id, i) => {
          const t = resolveTile(id, obd.values, byId);
          const level = worstLevel(limitLevel(id, t.value), limitLevel(t.sourceId, t.value));
          const bad = level === 'bad';
          const note =
            (bad ? LIMIT_NOTES[id] ?? LIMIT_NOTES[t.sourceId] : undefined) ??
            (level === 'ok' && (NO_OK_NOTE.has(id) || NO_OK_NOTE.has(t.sourceId)) ? undefined : levelNote(id, t.value, level) ?? levelNote(t.sourceId, t.value, level));
          const age = t.t !== undefined ? Math.max(0, Math.round((obd.now - t.t) / 1000)) : 0;
          const stale = obd.status === 'connected' && t.t !== undefined && obd.now - t.t > STALE_MS;
          const cls = ['dtile', i === 0 ? 'hero' : '', level ?? '', t.value === undefined ? 'empty' : '', stale ? 'stale' : ''].join(' ');
          return (
            <div key={id} className={cls}>
              <div className="dtile-label">{t.label}</div>
              {stale && <span className="dtile-age">{age < 60 ? `${age} с` : `${Math.floor(age / 60)} мин`}</span>}
              <div className="dtile-value">
                <span className="num">{fmtValue(t.sig, t.value)}</span>
                <span className="dtile-unit">{unitLabel(t.sig)}</span>
              </div>
              {note && <div className="dtile-note">{note}</div>}
              <Sparkline className="dtile-spark" data={obd.history.get(t.sourceId) ?? []} width={200} height={i === 0 ? 34 : 22} fluid />
            </div>
          );
        })}
      </div>
      {obd.status !== 'connected' && <p className="muted small">Свържи адаптера или пусни демо режима от „Връзка“.</p>}
    </section>
  );
}
