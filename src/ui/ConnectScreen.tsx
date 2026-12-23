import { useEffect, useState } from 'react';
import type { ObdApi } from '../obd/useObd';
import { WebBluetoothTransport } from '../obd/transport/WebBluetoothTransport';
import { getCustomServiceUuid, setCustomServiceUuid } from '../obd/transport/bleCandidates';
import { getSetting, setSetting } from '../data/db';

export function ConnectScreen({ obd }: { obd: ObdApi }) {
  const [odo, setOdo] = useState('');
  const [uuid, setUuid] = useState(getCustomServiceUuid() ?? '');
  const bleOk = WebBluetoothTransport.isAvailable();
  const states = Object.values(obd.cmdStates);
  const ok = states.filter((s) => s === 'ok').length;
  const unsupported = states.filter((s) => s === 'unsupported').length;

  useEffect(() => {
    void getSetting<number | null>('odoBase', null).then((v) => v && setOdo(String(v)));
  }, []);

  const saveOdo = (v: string) => {
    setOdo(v);
    const n = parseInt(v.replace(/\D/g, ''), 10);
    void setSetting('odoBase', Number.isFinite(n) ? n : null);
  };

  return (
    <section className="screen">
      <h1>Диагностика</h1>
      <p className="muted">{obd.profile.name}</p>

      {!obd.active ? (
        <>
          <button className="primary big" disabled={obd.status === 'connecting'} onClick={() => obd.start('ble')}>
            {obd.status === 'connecting' ? 'Свързване…' : 'Свържи адаптер'}
          </button>
          {!bleOk && (
            <p className="warn">Този браузър няма Bluetooth. На iPhone отвори страницата в приложението Bluefy.</p>
          )}
          <button className="ghost" onClick={() => obd.start('demo')}>
            Демо режим (без кола)
          </button>
          {obd.error && <p className="warn">{obd.error}</p>}

          <label className="field">
            Километраж сега (от таблото)
            <input inputMode="numeric" value={odo} onChange={(e) => saveOdo(e.target.value)} placeholder="напр. 128450" />
          </label>
          <p className="muted small">Ползва се за сравненията по километри, ако колата не дава километража сама.</p>

          <details>
            <summary>Настройка на адаптера</summary>
            <label className="field">
              UUID на BLE услугата (от nRF Connect)
              <input
                value={uuid}
                onChange={(e) => {
                  setUuid(e.target.value);
                  setCustomServiceUuid(e.target.value || null);
                }}
                placeholder="напр. FFF0 или пълен UUID"
              />
            </label>
            <a href="./test.html">Отвори тестовата страница за адаптера →</a>
          </details>
        </>
      ) : (
        <>
          <div className="card">
            <div className="row">
              <span>Адаптер</span>
              <b>{obd.adapter?.id || 'ELM327'}</b>
            </div>
            <div className="row">
              <span>Връзка</span>
              <b>{obd.adapter?.transport}</b>
            </div>
            <div className="row">
              <span>Напрежение</span>
              <b>{obd.adapter?.voltage}</b>
            </div>
            <div className="row">
              <span>Заявки в секунда</span>
              <b>{obd.rps || '…'}</b>
            </div>
            <div className="row">
              <span>Команди: работят / не се поддържат</span>
              <b>
                {ok} / {unsupported}
              </b>
            </div>
            <div className="row">
              <span>Екранът остава включен</span>
              <b>{obd.wakeLock ? 'да' : 'не — изключи автоматичното заключване'}</b>
            </div>
          </div>
          {obd.status === 'reconnecting' && (
            <p className="warn">Връзката прекъсна. Връщам я сам, пътуването продължава.</p>
          )}
          <p className="muted small">Записът тече автоматично. Натисни „Край“, когато спреш колата.</p>
          <button className="primary big" onClick={() => obd.stop()}>
            Край на пътуването
          </button>
        </>
      )}

      {obd.lastSummary && (
        <div className="card">
          <b>Последна сесия</b>
          <div className="row">
            <span>Разстояние</span>
            <b>{obd.lastSummary.distanceKm} км</b>
          </div>
          <div className="row">
            <span>Показатели</span>
            <b>{Object.keys(obd.lastSummary.all).length}</b>
          </div>
        </div>
      )}

      <details>
        <summary>Дневник ({obd.log.length})</summary>
        <pre className="log">{obd.log.join('\n')}</pre>
      </details>
    </section>
  );
}
