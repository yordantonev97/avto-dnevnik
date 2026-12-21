import { useEffect, useMemo, useState } from 'react';
import type { ObdApi } from '../obd/useObd';
import { DASH_DEFAULT, DASH_ITEMS, TILES_KEY as KEY, allSignals } from '../obd/signals';
import { getSetting, setSetting } from '../data/db';
import { unitLabel } from './format';
import { ArcGauge, BalanceBar, LimitBar } from './Gauges';
import {
  fmtDash,
  heroScale,
  migrateTiles,
  resolveTile,
  STALE_MS,
  TEMP_SCALE,
  tileKind,
  tileLimits,
  tileStatus,
  type TileData,
  type TileKind,
} from './dash';

const MAX_TILES = 12;

export function TilesScreen({ obd, editing, onDone }: { obd: ObdApi; editing: boolean; onDone: () => void }) {
  const signals = useMemo(() => allSignals(obd.profile), [obd.profile]);
  const byId = useMemo(() => new Map(signals.map((s) => [s.id, s])), [signals]);
  const [tiles, setTiles] = useState<string[]>(DASH_DEFAULT);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    void getSetting<string[]>(KEY, DASH_DEFAULT).then((saved) => {
      const next = migrateTiles(saved, MAX_TILES);
      setTiles(next);
      if (next !== saved) void setSetting(KEY, next);
    });
  }, []);

  const save = (next: string[]) => {
    setTiles(next);
    obd.setDashTiles(next);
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
          <button onClick={onDone}>Готово</button>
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

  // Корекциите на горивото се оценяват само на загрят двигател.
  const coolant = resolveTile('coolant', obd.values, byId).value;
  const view = (id: string): TileView => {
    const t = resolveTile(id, obd.values, byId);
    const { level, note } = tileStatus(t, coolant);
    const age = t.t !== undefined ? Math.max(0, Math.round((obd.now - t.t) / 1000)) : 0;
    const stale = obd.status === 'connected' && t.t !== undefined && obd.now - t.t > STALE_MS;
    return {
      t,
      note,
      age: stale ? (age < 60 ? `преди ${age} с` : `преди ${Math.floor(age / 60)} мин`) : undefined,
      cls: [level ?? '', t.value === undefined ? 'empty' : '', stale ? 'stale' : ''].join(' '),
    };
  };

  // Скорост + обороти са един уред, когато скоростта е голямата плочка.
  const [heroId, ...others] = tiles;
  const withRpm = heroId === 'speed' && others.includes('rpm');
  const rest = others.filter((id) => !(withRpm && id === 'rpm'));
  const of = (kind: TileKind) => rest.filter((id) => tileKind(id) === kind).map(view);
  const temps = of('temp');
  const trims = of('trim');
  const small = of('small');

  return (
    <section className="cluster">
      {heroId && <Hero main={view(heroId)} rpm={withRpm ? view('rpm') : undefined} />}
      <div className="cluster-rest">
        {temps.map(({ t, note, age, cls }) => (
          <div key={t.id} className={`trow ${cls}`}>
            <div className="trow-head">
              <span className="trow-name">{t.label}</span>
              <span className="note">{age ?? note}</span>
            </div>
            <LimitBar value={t.value} scale={TEMP_SCALE} {...tileLimits(t)} />
            <div className="trow-value num">
              {fmtDash(t)}
              <small>°C</small>
            </div>
          </div>
        ))}
        {trims.length > 0 && (
          <div className="trims">
            {trims.map(({ t, note, age, cls }) => {
              const { warn = 10, bad = 25 } = tileLimits(t);
              return (
                <div key={t.id} className={`trim ${cls}`}>
                  <span className="cell-name">{t.label}</span>
                  <div className="trim-line">
                    <span className="num">
                      {fmtDash(t)}
                      <small>%</small>
                    </span>
                    <span className="note">{age ?? (note === 'норма' ? '' : note)}</span>
                  </div>
                  <BalanceBar value={t.value} warn={warn} bad={bad} />
                </div>
              );
            })}
          </div>
        )}
        {small.length > 0 && (
          <div className={`cells ${small.some(({ t }) => t.label.length > 11) ? 'wide' : ''}`}>
            {small.map(({ t, note, age, cls }) => {
              // Предупреждението заема реда на мерната единица, а тя отива до числото.
              const alert = age ?? (note === 'норма' ? undefined : note?.replace('⚠ ', ''));
              return (
                <div key={t.id} className={`cell ${cls}`}>
                  <span className="cell-name">{t.label}</span>
                  <span className="num">
                    {fmtDash(t)}
                    {alert && <small>{unitLabel(t.sig)}</small>}
                  </span>
                  {alert ? <span className="note">{alert}</span> : <span className="cell-unit">{unitLabel(t.sig)}</span>}
                </div>
              );
            })}
          </div>
        )}
        {obd.status !== 'connected' && <p className="muted small hint">Свържи адаптера или пусни демо режима от „Връзка“.</p>}
      </div>
    </section>
  );
}

interface TileView {
  t: TileData;
  note?: string;
  /** Попълнено само когато стойността е остаряла. */
  age?: string;
  cls: string;
}

function Hero({ main, rpm }: { main: TileView; rpm?: TileView }) {
  const arc = heroScale(rpm ? 'rpm' : main.t.id);
  const text = fmtDash(main.t);
  return (
    <div className={`hero ${main.cls} ${arc ? '' : 'plain'}`}>
      {arc && <ArcGauge value={(rpm ?? main).t.value} {...arc} />}
      <div className="hero-text">
        {main.t.id !== 'speed' && <span className="cell-name">{main.t.label}</span>}
        <span className={`num ${text.length > 3 || main.t.id !== 'speed' ? 'long' : ''}`}>{text}</span>
        <span className="cell-unit">{unitLabel(main.t.sig)}</span>
        {rpm ? (
          <span className={`hero-rpm ${rpm.cls}`}>
            {fmtDash(rpm.t)} <small>{rpm.age ?? 'об/мин'}</small>
          </span>
        ) : null}
        {(main.age || main.note) && <span className="note">{main.age ?? main.note}</span>}
      </div>
    </div>
  );
}
