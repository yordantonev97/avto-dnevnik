import { useState } from 'react';
import { useObd } from './obd/useObd';
import { ConnectScreen } from './ui/ConnectScreen';
import { TilesScreen } from './ui/TilesScreen';
import { AllScreen } from './ui/AllScreen';
import { TrendsScreen } from './ui/TrendsScreen';
import { STALE_MS } from './ui/dash';
import { TAB_ICONS } from './ui/Icons';

type Tab = 'connect' | 'tiles' | 'all' | 'trends';
const TABS: { id: Tab; label: string }[] = [
  { id: 'connect', label: 'Връзка' },
  { id: 'tiles', label: 'Табло' },
  { id: 'all', label: 'Всичко' },
  { id: 'trends', label: 'Тенденции' },
];

export default function App() {
  const obd = useObd();
  const [tab, setTab] = useState<Tab>('connect');
  const [editing, setEditing] = useState(false);
  const live = obd.active;
  const reconnecting = obd.status === 'reconnecting';
  const stalled = live && obd.now - obd.lastDataAt > STALE_MS;

  return (
    <div className="app">
      <header className="bar">
        <span className={`dot ${live ? (stalled || reconnecting ? 'warn' : 'on') : ''}`}>
          {!live ? 'Няма връзка' : reconnecting ? 'Връщам връзката…' : stalled ? `Няма данни ${Math.round((obd.now - obd.lastDataAt) / 1000)} с` : obd.demo ? 'Демо режим, примерни данни' : 'Записва'}
        </span>
        {tab === 'tiles' && !editing ? (
          <button className="link" onClick={() => setEditing(true)}>
            Промени
          </button>
        ) : (
          <span className="brand">Авто Дневник</span>
        )}
      </header>
      <main>
        {tab === 'connect' && <ConnectScreen obd={obd} />}
        {tab === 'tiles' && <TilesScreen obd={obd} editing={editing} onDone={() => setEditing(false)} />}
        {tab === 'all' && <AllScreen obd={obd} />}
        {tab === 'trends' && <TrendsScreen obd={obd} />}
      </main>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            {TAB_ICONS[t.id]}
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
