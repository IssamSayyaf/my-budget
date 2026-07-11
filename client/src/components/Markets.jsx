import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, LineChart, Line, YAxis, Tooltip } from 'recharts';
import { api } from '../api.js';
import { useFetch, Modal, Field, Empty } from '../ui.jsx';
import { COLOR_VALUE, tooltipStyle } from '../theme.js';
import { CATALOG } from '../market-catalog.js';

// Strategies where the threshold is a % (vs an absolute price).
const PCT_STRATEGIES = new Set(['drop', 'rise', 'near_52w_low']);

const strategySummary = (t) => ({
  drop: `alert on −${t.threshold}% day`,
  rise: `alert on +${t.threshold}% day`,
  below: `alert below ${t.threshold}`,
  above: `alert above ${t.threshold}`,
  near_52w_low: `alert within ${t.threshold}% of 52w low`,
}[t.strategy] ?? t.strategy);

const money = (v, cur) => v == null ? '—'
  : `${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur ?? ''}`;

/** Watchlist with live prices, alert strategies, and per-year history. */
export default function Markets({ version, refresh }) {
  const [reload, setReload] = useState(0);
  const { data, error } = useFetch('/api/tickers', [version, reload]);
  const { data: alertData } = useFetch('/api/alerts', [version, reload]);
  const [dialog, setDialog] = useState(null); // {ticker?} — add/edit
  const [openHistory, setOpenHistory] = useState(null); // ticker id expanded

  if (error) return <Empty>Could not reach the server: {error}</Empty>;
  if (!data) return <Empty>Loading market data…</Empty>;

  const bump = () => { setReload((r) => r + 1); refresh(); };

  const remove = async (t) => {
    if (window.confirm(`Stop watching ${t.symbol}?`)) {
      await api.del(`/api/tickers/${t.id}`);
      bump();
    }
  };

  const markSeen = async () => {
    await api.post('/api/alerts/mark-seen', {});
    bump();
  };

  const askNotifications = () => {
    if ('Notification' in window) Notification.requestPermission();
  };

  return (
    <div>
      <div className="toolbar">
        <button className="btn btn-primary" onClick={() => setDialog({})}>➕ Watch a symbol</button>
        <button className="btn" onClick={() => setReload((r) => r + 1)}>↻ Refresh prices</button>
        {'Notification' in window && Notification.permission === 'default' && (
          <button className="btn" onClick={askNotifications}>🔔 Enable desktop notifications</button>
        )}
      </div>

      {(alertData?.alerts?.length ?? 0) > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head-row">
            <div className="card-title" style={{ marginBottom: 0 }}>
              Alerts {alertData.unseen > 0 && <span className="badge">{alertData.unseen} new</span>}
            </div>
            {alertData.unseen > 0 && <button className="btn btn-sm" onClick={markSeen}>Mark all seen</button>}
          </div>
          <div className="tx-list" style={{ borderTop: 'none' }}>
            {alertData.alerts.slice(0, 12).map((a) => (
              <div className="tx-row" key={a.id} style={{ opacity: a.seen ? 0.55 : 1 }}>
                <span className="tx-date">{a.date}</span>
                <span className="tag">{a.symbol}</span>
                <span className="tx-payee" style={{ whiteSpace: 'normal' }}>{a.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.tickers.length === 0 ? (
        <Empty>
          Watch the price of anything you invest in — an ETF (e.g. <code>VWCE.DE</code>),
          a stock (<code>AAPL</code>) or crypto (<code>BTC-EUR</code>) — and pick a
          strategy: the app checks prices every 5 minutes and alerts you when it fires.
        </Empty>
      ) : (
        <div className="card">
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Symbol</th><th>Name</th>
                  <th className="num">Price</th><th className="num">Today</th>
                  <th className="num">52-week range</th><th>Strategy</th><th />
                </tr>
              </thead>
              <tbody>
                {data.tickers.map((t) => {
                  const q = t.quote;
                  return (
                    <React.Fragment key={t.id}>
                      <tr>
                        <td><b>{t.symbol}</b></td>
                        <td>{t.label || q?.name || '—'}</td>
                        <td className="num">{q ? money(q.price, q.currency) : <span className="error-text">{t.quoteError}</span>}</td>
                        <td className="num" style={{ color: !q ? 'inherit' : q.changePct < 0 ? 'var(--bad)' : q.changePct > 0 ? 'var(--good)' : 'inherit' }}>
                          {q ? `${q.changePct > 0 ? '+' : ''}${q.changePct}%` : '—'}
                        </td>
                        <td className="num">{q?.low52 != null ? `${q.low52} – ${q.high52}` : '—'}</td>
                        <td><span className="tag">{strategySummary(t)}</span></td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          <button className="btn btn-sm" onClick={() => setOpenHistory(openHistory === t.id ? null : t.id)}>
                            {openHistory === t.id ? 'Hide' : 'History'}
                          </button>{' '}
                          <button className="icon-btn" title="Edit strategy" onClick={() => setDialog({ ticker: t })}>✏️</button>
                          <button className="icon-btn" title="Remove" onClick={() => remove(t)}>🗑</button>
                        </td>
                      </tr>
                      {openHistory === t.id && (
                        <tr>
                          <td colSpan={7} style={{ background: 'var(--page)' }}>
                            <TickerHistory ticker={t} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {dialog && (
        <TickerDialog
          ticker={dialog.ticker}
          strategies={data.strategies}
          onClose={() => setDialog(null)}
          onDone={() => { setDialog(null); bump(); }}
        />
      )}
    </div>
  );
}

/** Last-month price line + yearly returns & dividends per share. */
function TickerHistory({ ticker }) {
  const { data: hist, error } = useFetch(`/api/tickers/${ticker.id}/history`, [ticker.id]);
  const spark = (ticker.quote?.spark ?? []).map((v, i) => ({ i, v }));

  return (
    <div style={{ padding: '10px 4px' }}>
      {spark.length > 1 && (
        <div style={{ marginBottom: 12 }}>
          <div className="card-title">Last month</div>
          <ResponsiveContainer width="100%" height={90}>
            <LineChart data={spark} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
              <YAxis domain={['auto', 'auto']} hide />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={() => ''}
                formatter={(v) => [`${v} ${ticker.quote?.currency ?? ''}`, ticker.symbol]} />
              <Line type="monotone" dataKey="v" stroke={COLOR_VALUE} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="card-title">Year by year — return and payout per share</div>
      {error && <div className="error-text">{error}</div>}
      {!hist && !error && <Empty>Loading history…</Empty>}
      {hist && (
        <>
          <div className="table-scroll" style={{ maxWidth: 560 }}>
            <table className="table">
              <thead>
                <tr><th>Year</th><th className="num">Return</th><th className="num">Dividends / share</th></tr>
              </thead>
              <tbody>
                {hist.years.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num" style={{ color: y.returnPct < 0 ? 'var(--bad)' : 'var(--good)' }}>
                      {y.returnPct != null ? `${y.returnPct > 0 ? '+' : ''}${y.returnPct}%` : '—'}
                    </td>
                    <td className="num">{y.dividendPerShare ? money(y.dividendPerShare, hist.currency) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tile-sub" style={{ maxWidth: 640, marginTop: 10 }}>
            📖 How to read this: <b>Return</b> is the yearly total return including
            reinvested distributions. <b>Dividends / share</b> is the cash actually
            paid out per share that year — a <i>distributing</i> ETF pays this to
            your broker account (your "share profit"), while an <i>accumulating</i>
            ETF shows ~0 here because it reinvests internally and the profit shows
            up in the price instead. Multiply dividends/share by your share count
            for your yearly payout.
          </p>
        </>
      )}
    </div>
  );
}

/** Add / edit a watched symbol and its alert strategy. Picking a symbol
 *  offers three routes: search Yahoo's whole universe, browse the curated
 *  clusters (ETFs, stocks, crypto, gold, indices...), or type it manually. */
function TickerDialog({ ticker, strategies, onClose, onDone }) {
  const editing = Boolean(ticker);
  const [symbol, setSymbol] = useState(ticker?.symbol ?? '');
  const [label, setLabel] = useState(ticker?.label ?? '');
  const [strategy, setStrategy] = useState(ticker?.strategy ?? 'drop');
  const [threshold, setThreshold] = useState(ticker?.threshold ?? 5);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Picker state (add mode only)
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null); // live search results
  const [group, setGroup] = useState(CATALOG[0].group);

  // Debounced search over everything Yahoo knows.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults(null); return; }
    const t = setTimeout(async () => {
      try {
        const out = await api.get(`/api/market-search?q=${encodeURIComponent(q)}`);
        setResults(out.results);
      } catch { setResults([]); }
    }, 350);
    return () => clearTimeout(t);
  }, [query]);

  const pick = (sym, name) => {
    setSymbol(sym);
    setLabel(name);
    setQuery('');
    setResults(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const th = parseFloat(threshold);
    if (!Number.isFinite(th) || th <= 0) return setError('Threshold must be a positive number.');
    if (!editing && !symbol.trim()) return setError('Pick or type a symbol first.');
    setBusy(true);
    try {
      if (editing) await api.put(`/api/tickers/${ticker.id}`, { label, strategy, threshold: th });
      else await api.post('/api/tickers', { symbol, label, strategy, threshold: th });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const items = CATALOG.find((c) => c.group === group)?.items ?? [];

  return (
    <Modal title={editing ? `Edit ${ticker.symbol}` : 'Watch a symbol'} onClose={onClose} wide>
      <form onSubmit={submit}>
        {!editing && (
          <>
            <Field label="Search anything — company, ETF, coin, index… (or pick from the lists below)">
              <input autoFocus value={query} placeholder="e.g. vanguard all-world, apple, bitcoin, dax"
                onChange={(e) => setQuery(e.target.value)} />
            </Field>

            {results !== null ? (
              <div className="picker-list">
                {results.length === 0 && <Empty>No matches.</Empty>}
                {results.map((r) => (
                  <button type="button" key={r.symbol} className="picker-row"
                    onClick={() => pick(r.symbol, r.name)}>
                    <b>{r.symbol}</b>
                    <span className="picker-name">{r.name}</span>
                    <span className="tag">{r.type}{r.exchange ? ` · ${r.exchange}` : ''}</span>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="picker-groups">
                  {CATALOG.map((c) => (
                    <button type="button" key={c.group}
                      className={`range-btn${group === c.group ? ' active' : ''}`}
                      onClick={() => setGroup(c.group)}>
                      {c.group}
                    </button>
                  ))}
                </div>
                <div className="picker-list">
                  {items.map((it) => (
                    <button type="button" key={it.symbol}
                      className={`picker-row${symbol === it.symbol ? ' picked' : ''}`}
                      onClick={() => pick(it.symbol, it.name)}>
                      <b>{it.symbol}</b>
                      <span className="picker-name">{it.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            <Field label="Selected symbol (you can also type one directly)">
              <input value={symbol} placeholder="e.g. VWCE.DE, AAPL, BTC-EUR"
                onChange={(e) => setSymbol(e.target.value.toUpperCase())} style={{ width: 200 }} />
            </Field>
          </>
        )}
        <Field label="Label (optional)">
          <input value={label} placeholder="e.g. World ETF" onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Alert strategy">
          <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {Object.entries(strategies).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
        </Field>
        <Field label={PCT_STRATEGIES.has(strategy) ? 'N = percent' : 'N = price level'}>
          <input type="number" step="0.01" min="0" value={threshold}
            onChange={(e) => setThreshold(e.target.value)} style={{ width: 140 }} />
        </Field>
        <p className="tile-sub">
          Prices are checked every 5 minutes while the app is running; alerts
          appear here, on the 🔔 bell, and as desktop notifications if enabled.
        </p>
        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Checking symbol…' : editing ? 'Save' : 'Start watching'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
