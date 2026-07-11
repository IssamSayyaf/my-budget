// Market watchlist: live prices, alert strategies, and per-year ETF history.
//
// Data source: Yahoo Finance's public chart endpoint (no key). NOTE: price
// lookups do leave the laptop — but they only carry the ticker symbol,
// never any personal or budget data. Quotes are cached for 5 minutes.
//
// Alert strategies (threshold meaning depends on the strategy):
//   drop          — today's change ≤ −threshold %          ("fell too much")
//   rise          — today's change ≥ +threshold %          ("rose too much")
//   below         — price ≤ threshold (absolute price)     ("buy target hit")
//   above         — price ≥ threshold (absolute price)     ("take-profit hit")
//   near_52w_low  — price within threshold % of the 52-week low ("dip zone")
import { Router } from 'express';
import db from './db.js';
import { r2 } from './compute.js';

const UA = { 'User-Agent': 'Mozilla/5.0 (budget-app; personal use)' };
const QUOTE_TTL_MS = 5 * 60 * 1000;
const POLL_MS = 5 * 60 * 1000;

// ------------------------------------------------------------------ quotes

const quoteCache = new Map(); // symbol -> {at, data}

async function yahooChart(symbol, params) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params}`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`price lookup failed for ${symbol} (HTTP ${res.status})`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error(json?.chart?.error?.description || `unknown symbol ${symbol}`);
  return result;
}

export async function getQuote(symbol) {
  const hit = quoteCache.get(symbol);
  if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.data;

  const c = await yahooChart(symbol, 'range=1mo&interval=1d');
  const meta = c.meta;
  const closes = (c.indicators?.quote?.[0]?.close ?? []).filter((v) => v != null);
  const price = meta.regularMarketPrice;
  const prevClose = meta.chartPreviousClose ?? closes[closes.length - 2] ?? price;
  const data = {
    symbol,
    name: meta.shortName || meta.longName || symbol,
    currency: meta.currency,
    price: r2(price),
    prevClose: r2(prevClose),
    changePct: prevClose ? r2(((price - prevClose) / prevClose) * 100) : 0,
    high52: meta.fiftyTwoWeekHigh != null ? r2(meta.fiftyTwoWeekHigh) : null,
    low52: meta.fiftyTwoWeekLow != null ? r2(meta.fiftyTwoWeekLow) : null,
    spark: closes.map(r2), // last month of closes for the mini chart
  };
  quoteCache.set(symbol, { at: Date.now(), data });
  return data;
}

/** Yearly history for a symbol: price return % and dividends per share.
 *  Return uses adjusted closes (so it includes reinvested distributions);
 *  dividends column shows what a distributing fund actually paid out. */
export async function getYearlyHistory(symbol) {
  const c = await yahooChart(symbol, 'range=10y&interval=1mo&events=div');
  const ts = c.timestamp ?? [];
  const adj = c.indicators?.adjclose?.[0]?.adjclose ?? [];
  const byYear = new Map(); // year -> {first, last}
  ts.forEach((t, i) => {
    const v = adj[i];
    if (v == null) return;
    const year = new Date(t * 1000).getUTCFullYear();
    const y = byYear.get(year) ?? { first: v, last: v };
    y.last = v;
    if (!byYear.has(year)) byYear.set(year, y);
  });
  const dividends = {}; // year -> per-share total
  for (const d of Object.values(c.events?.dividends ?? {})) {
    const year = new Date(d.date * 1000).getUTCFullYear();
    dividends[year] = (dividends[year] ?? 0) + d.amount;
  }
  const years = [...byYear.entries()]
    .map(([year, y]) => ({
      year,
      returnPct: y.first ? r2(((y.last - y.first) / y.first) * 100) : null,
      dividendPerShare: dividends[year] != null ? r2(dividends[year]) : 0,
    }))
    .sort((a, b) => b.year - a.year);
  return { symbol, currency: c.meta.currency, years };
}

// ------------------------------------------------------------- strategies

export const STRATEGIES = {
  drop: {
    label: 'Alert when it falls more than N % in a day',
    check: (q, t) => q.changePct <= -t
      && `${q.symbol} fell ${Math.abs(q.changePct)}% today (${q.price} ${q.currency}) — your ${t}% drop alert.`,
  },
  rise: {
    label: 'Alert when it rises more than N % in a day',
    check: (q, t) => q.changePct >= t
      && `${q.symbol} rose ${q.changePct}% today (${q.price} ${q.currency}) — your ${t}% rise alert.`,
  },
  below: {
    label: 'Alert when the price goes below N (buy target)',
    check: (q, t) => q.price <= t
      && `${q.symbol} is at ${q.price} ${q.currency}, at/below your buy target of ${t}.`,
  },
  above: {
    label: 'Alert when the price goes above N (take-profit)',
    check: (q, t) => q.price >= t
      && `${q.symbol} is at ${q.price} ${q.currency}, at/above your take-profit level of ${t}.`,
  },
  near_52w_low: {
    label: 'Alert when it is within N % of its 52-week low (dip zone)',
    check: (q, t) => q.low52 != null && q.price <= q.low52 * (1 + t / 100)
      && `${q.symbol} is at ${q.price} ${q.currency}, within ${t}% of its 52-week low (${q.low52}).`,
  },
};

const insertAlert = db.prepare(
  'INSERT OR IGNORE INTO alerts (ticker_id, date, message) VALUES (?, ?, ?)'
);

async function evaluateTicker(t) {
  const q = await getQuote(t.symbol);
  const message = STRATEGIES[t.strategy]?.check(q, t.threshold);
  if (message) insertAlert.run(t.id, new Date().toISOString().slice(0, 10), message);
  return q;
}

export async function evaluateAll() {
  const tickers = db.prepare('SELECT * FROM tickers').all();
  await Promise.allSettled(tickers.map(evaluateTicker));
}

/** Background poll so alerts fire even while the user isn't looking. */
export function startPolling() {
  const tick = () => evaluateAll().catch((e) => console.error('market poll:', e.message));
  setTimeout(tick, 5_000); // shortly after boot
  setInterval(tick, POLL_MS).unref();
}

// ------------------------------------------------------------------ routes

const router = Router();
const bad = (res, msg) => res.status(400).json({ error: msg });

// Watchlist with live quotes (and strategies evaluated on the way).
router.get('/tickers', async (req, res) => {
  const tickers = db.prepare('SELECT * FROM tickers ORDER BY id').all();
  const rows = await Promise.all(tickers.map(async (t) => {
    try {
      return { ...t, quote: await evaluateTicker(t) };
    } catch (err) {
      return { ...t, quote: null, quoteError: err.message };
    }
  }));
  res.json({ tickers: rows, strategies: Object.fromEntries(
    Object.entries(STRATEGIES).map(([k, s]) => [k, s.label])
  ) });
});

router.post('/tickers', async (req, res) => {
  const { symbol, label = '', strategy = 'drop', threshold = 5 } = req.body;
  if (!symbol?.trim()) return bad(res, 'symbol is required');
  if (!STRATEGIES[strategy]) return bad(res, 'unknown strategy');
  if (!Number.isFinite(threshold) || threshold <= 0) return bad(res, 'threshold must be a positive number');
  const sym = symbol.trim().toUpperCase();
  try {
    await getQuote(sym); // validates the symbol exists before saving
  } catch (err) {
    return bad(res, err.message);
  }
  try {
    const info = db.prepare(
      'INSERT INTO tickers (symbol, label, strategy, threshold) VALUES (?, ?, ?, ?)'
    ).run(sym, label.trim(), strategy, threshold);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    bad(res, `${sym} is already on the watchlist`);
  }
});

router.put('/tickers/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM tickers WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'ticker not found' });
  const { label = t.label, strategy = t.strategy, threshold = t.threshold } = req.body;
  if (!STRATEGIES[strategy]) return bad(res, 'unknown strategy');
  if (!Number.isFinite(threshold) || threshold <= 0) return bad(res, 'threshold must be a positive number');
  db.prepare('UPDATE tickers SET label = ?, strategy = ?, threshold = ? WHERE id = ?')
    .run(label, strategy, threshold, t.id);
  res.json({ ok: true });
});

router.delete('/tickers/:id', (req, res) => {
  db.prepare('DELETE FROM tickers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Yearly returns + dividends per share ("how much does this ETF pay out?").
router.get('/tickers/:id/history', async (req, res) => {
  const t = db.prepare('SELECT * FROM tickers WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'ticker not found' });
  try {
    res.json(await getYearlyHistory(t.symbol));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Free-text search over Yahoo's whole instrument universe (stocks, ETFs,
// crypto, indices, futures) — powers the "find anything" box in the picker.
router.get('/market-search', async (req, res) => {
  const q = (req.query.q ?? '').trim();
  if (q.length < 2) return res.json({ results: [] });
  try {
    const r = await fetch(
      `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`,
      { headers: UA }
    );
    if (!r.ok) throw new Error(`search failed (HTTP ${r.status})`);
    const data = await r.json();
    res.json({
      results: (data.quotes ?? [])
        .filter((x) => x.symbol && x.quoteType !== 'OPTION')
        .map((x) => ({
          symbol: x.symbol,
          name: x.shortname || x.longname || x.symbol,
          type: x.quoteType,       // EQUITY | ETF | CRYPTOCURRENCY | INDEX | FUTURE
          exchange: x.exchDisp || x.exchange || '',
        })),
    });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

router.get('/alerts', (req, res) => {
  const alerts = db.prepare(`
    SELECT a.*, t.symbol, t.label FROM alerts a
    JOIN tickers t ON t.id = a.ticker_id
    ORDER BY a.id DESC LIMIT 50
  `).all();
  const unseen = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE seen = 0').get().n;
  res.json({ alerts, unseen });
});

router.post('/alerts/mark-seen', (req, res) => {
  db.prepare('UPDATE alerts SET seen = 1 WHERE seen = 0').run();
  res.json({ ok: true });
});

export default router;
