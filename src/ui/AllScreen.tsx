import { useMemo } from 'react';
import type { ObdApi } from '../obd/useObd';
import { allSignals } from '../obd/signals';
import { fmtValue, limitLevel, unitLabel } from './format';
import { Sparkline } from './Sparkline';

export function AllScreen({ obd }: { obd: ObdApi }) {
  const groups = useMemo(() => {
    const m = new Map<string, ReturnType<typeof allSignals>>();
    for (const s of allSignals(obd.profile)) {
      if (!m.has(s.group)) m.set(s.group, []);
      m.get(s.group)!.push(s);
    }
    return [...m.entries()];
  }, [obd.profile]);

  const withValues = groups
    .map(([g, sigs]) => [g, sigs.filter((s) => obd.values[s.id])] as const)
    .filter(([, sigs]) => sigs.length);

  return (
    <section className="screen">
      <h1>Всички показатели</h1>
      {!withValues.length && <p className="muted">Още няма данни. Свържи адаптера или пусни демо режима.</p>}
      {withValues.map(([group, sigs]) => (
        <div key={group} className="group">
          <h2>{group}</h2>
          <ul className="values">
            {sigs.map((s) => {
              const v = obd.values[s.id]?.value;
              const numeric = !['offon', 'noyes', 'onoff', 'yesno'].includes(s.unit ?? '') && !s.map;
              return (
                <li key={s.id} className={limitLevel(s.id, v) === 'ok' ? '' : limitLevel(s.id, v) ?? ''}>
                  <span className="name">{s.name}</span>
                  {numeric && <Sparkline data={obd.history.get(s.id) ?? []} width={70} height={18} />}
                  <span className="val">
                    {fmtValue(s, v)} <small>{unitLabel(s)}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
