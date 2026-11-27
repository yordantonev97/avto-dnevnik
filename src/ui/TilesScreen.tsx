import { useEffect, useMemo, useState } from 'react';
import type { ObdApi } from '../obd/useObd';
import { DEFAULT_TILES, allSignals } from '../obd/signals';
import { getSetting, setSetting } from '../data/db';
import { fmtValue, outOfLimits, unitLabel } from './format';
import { Sparkline } from './Sparkline';

const MAX_TILES = 7;

export function TilesScreen({ obd }: { obd: ObdApi }) {
  const signals = useMemo(() => allSignals(obd.profile), [obd.profile]);
  const byId = useMemo(() => new Map(signals.map((s) => [s.id, s])), [signals]);
  const [tiles, setTiles] = useState<string[]>(DEFAULT_TILES);
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    void getSetting<string[]>('tiles', DEFAULT_TILES).then(setTiles);
  }, []);

  const toggle = (id: string) => {
    const next = tiles.includes(id) ? tiles.filter((t) => t !== id) : tiles.length < MAX_TILES ? [...tiles, id] : tiles;
    setTiles(next);
    void setSetting('tiles', next);
  };

  if (editing) {
    const q = filter.toLowerCase();
    const list = signals.filter((s) => !q || s.name.toLowerCase().includes(q) || s.nameEn.toLowerCase().includes(q) || s.group.toLowerCase().includes(q));
    return (
      <section className="screen">
        <div className="head">
          <h1>Избор на плочки</h1>
          <button onClick={() => setEditing(false)}>Готово</button>
        </div>
        <p className="muted">
          Избрани {tiles.length} от {MAX_TILES}
        </p>
        <input className="search" placeholder="Търси показател" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="pick">
          {list.map((s) => (
            <li key={s.id}>
              <label>
                <input type="checkbox" checked={tiles.includes(s.id)} onChange={() => toggle(s.id)} />
                <span>{s.name}</span>
                <small>{s.group}</small>
              </label>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section className="screen">
      <div className="head">
        <h1>Моите плочки</h1>
        <button onClick={() => setEditing(true)}>Промени</button>
      </div>
      <div className="tiles">
        {tiles.map((id) => {
          const sig = byId.get(id);
          const v = obd.values[id]?.value;
          const bad = outOfLimits(id, v);
          return (
            <div key={id} className={`tile${bad ? ' bad' : ''}${v === undefined ? ' empty' : ''}`}>
              <div className="tile-name">{sig?.name ?? id}</div>
              <div className="tile-value">
                {fmtValue(sig, v)}
                <span className="unit">{unitLabel(sig)}</span>
              </div>
              <Sparkline data={obd.history.get(id) ?? []} width={140} height={26} />
            </div>
          );
        })}
      </div>
      {obd.status !== 'connected' && <p className="muted">Свържи адаптера или пусни демо режима от „Връзка“.</p>}
    </section>
  );
}
