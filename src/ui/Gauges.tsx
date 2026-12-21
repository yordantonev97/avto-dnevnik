import { scalePct, type Scale } from './dash';

const ARC = 'M37.3 201.2 A140 140 0 1 1 307.7 201.2';
/** Дъгата е 210°: от 195° до −15°. */
const point = (part: number, r: number) => {
  const a = ((195 - 210 * part) * Math.PI) / 180;
  return { x: 172.5 + r * Math.cos(a), y: 165 - r * Math.sin(a) + 5 };
};

/** Голямата дъга. Деленията са равни части от скалата. */
export function ArcGauge({ value, scale, marks }: { value?: number; scale: Scale; marks: string[] }) {
  const steps = marks.length - 1;
  const pct = value === undefined ? 0 : scalePct(value, scale);
  return (
    <svg className="arc" viewBox="0 0 345 232" aria-hidden="true">
      <path d={ARC} pathLength={100} className="arc-track" />
      <path d={ARC} pathLength={100} className="arc-fill" strokeDasharray="100 110" style={{ strokeDashoffset: 100 - pct }} />
      {marks.slice(1, -1).map((m, i) => (
        <line key={m} x1="25" y1="165" x2="41" y2="165" className="arc-cut" transform={`rotate(${-15 + (210 / steps) * (i + 1)} 172.5 165)`} />
      ))}
      {marks.map((m, i) => (
        <text key={m} {...point(i / steps, 112)} className="arc-mark">
          {m}
        </text>
      ))}
    </svg>
  );
}

/** Лента със зоните „внимание“ и „извън норма“ и белег за текущата стойност. */
export function LimitBar({ value, scale, warn, bad }: { value?: number; scale: Scale; warn?: number; bad?: number }) {
  const warnAt = warn === undefined ? undefined : scalePct(warn, scale);
  const badAt = bad === undefined ? 100 : scalePct(bad, scale);
  return (
    <div className="gbar" aria-hidden="true">
      <i className="gbar-track" />
      {warnAt !== undefined && <i className="gbar-warn" style={{ left: `${warnAt}%`, right: `${100 - badAt}%` }} />}
      {bad !== undefined && <i className="gbar-bad" style={{ left: `${badAt}%` }} />}
      {value !== undefined && <Marker pct={scalePct(value, scale)} />}
    </div>
  );
}

/** Лента с нула в средата — за корекциите на горивото. */
export function BalanceBar({ value, warn, bad }: { value?: number; warn: number; bad: number }) {
  const edge = 50 - (warn / bad) * 50;
  return (
    <div className="gbar" aria-hidden="true">
      <i className="gbar-warn" style={{ left: 0, right: 0 }} />
      <i className="gbar-track" style={{ left: `${edge}%`, right: `${edge}%` }} />
      <i className="gbar-zero" />
      {value !== undefined && <Marker pct={scalePct(value, [-bad, bad])} />}
    </div>
  );
}

function Marker({ pct }: { pct: number }) {
  return (
    <div className="gbar-pos" style={{ transform: `translateX(${pct}%)` }}>
      <i />
    </div>
  );
}
