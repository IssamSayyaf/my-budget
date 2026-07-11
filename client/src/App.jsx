import React, { useEffect, useRef, useState } from 'react';
import Dashboard from './components/Dashboard.jsx';
import Wallets from './components/Wallets.jsx';
import Investments from './components/Investments.jsx';
import Markets from './components/Markets.jsx';
import Assistant from './components/Assistant.jsx';
import { api } from './api.js';
import { currentMonth } from './format.js';

const TABS = ['Dashboard', 'Wallets', 'Investments', 'Markets', 'Assistant'];

export default function App() {
  const [tab, setTab] = useState('Dashboard');
  const [month, setMonth] = useState(currentMonth());
  // Bumped after every mutation; views depend on it, so all derived numbers
  // and charts refetch immediately — no manual refresh anywhere.
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);

  // Market alerts: poll every minute, badge the bell, and raise a desktop
  // notification for alerts that appeared since the last poll.
  const [unseen, setUnseen] = useState(0);
  const lastAlertId = useRef(null);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const { alerts, unseen: n } = await api.get('/api/alerts');
        if (!alive) return;
        setUnseen(n);
        const newest = alerts[0]?.id ?? 0;
        if (lastAlertId.current !== null && newest > lastAlertId.current
            && 'Notification' in window && Notification.permission === 'granted') {
          for (const a of alerts.filter((x) => x.id > lastAlertId.current).slice(0, 3)) {
            new Notification(`📈 ${a.symbol}`, { body: a.message });
          }
        }
        lastAlertId.current = newest;
      } catch { /* server briefly down — try again next minute */ }
    };
    poll();
    const id = setInterval(poll, 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [version]);

  const shared = { month, version, refresh, goToInvestments: () => setTab('Investments') };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">💶 My Budget</div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t}
              className={`tab${tab === t ? ' tab-active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t}
              {t === 'Markets' && unseen > 0 && <span className="bell-badge">{unseen}</span>}
            </button>
          ))}
        </nav>
        <button className="icon-btn" title="Market alerts" style={{ fontSize: 17 }}
          onClick={() => setTab('Markets')}>
          🔔{unseen > 0 && <span className="bell-badge">{unseen}</span>}
        </button>
        <input
          type="month"
          className="month-picker"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          aria-label="Month"
        />
      </header>
      <main className="content">
        {tab === 'Dashboard' && <Dashboard {...shared} />}
        {tab === 'Wallets' && <Wallets {...shared} />}
        {tab === 'Investments' && <Investments {...shared} />}
        {tab === 'Markets' && <Markets {...shared} />}
        {/* Assistant stays mounted so the conversation survives tab switches. */}
        <div style={{ display: tab === 'Assistant' ? 'block' : 'none' }}>
          <Assistant {...shared} />
        </div>
      </main>
    </div>
  );
}
