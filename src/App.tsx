import { useState } from 'react';
import { useObd } from './obd/useObd';
import { ConnectScreen } from './ui/ConnectScreen';
import { TilesScreen } from './ui/TilesScreen';
import { AllScreen } from './ui/AllScreen';
import { TrendsScreen } from './ui/TrendsScreen';

type Tab = 'connect' | 'tiles' | 'all' | 'trends';
const TABS: { id: Tab; label: string }[] = [
  { id: 'connect', label: 'Връзка' },
  { id: 'tiles', label: 'Плочки' },
  { id: 'all', label: 'Всичко' },
  { id: 'trends', label: 'Тенденции' },
];

export default function App() {
  const obd = useObd();
  const [tab, setTab] = useState<Tab>('connect');
  const live = obd.status === 'connected';

  return (
    <div className="app">
      <header className="bar">
        <span className="brand">Авто Дневник</span>
        <span className={`dot ${live ? 'on' : ''}`}>{live ? 'запис' : 'няма връзка'}</span>
      </header>
      <main>
        {tab === 'connect' && <ConnectScreen obd={obd} />}
        {tab === 'tiles' && <TilesScreen obd={obd} />}
        {tab === 'all' && <AllScreen obd={obd} />}
        {tab === 'trends' && <TrendsScreen obd={obd} />}
      </main>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
