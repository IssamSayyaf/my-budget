-- Envelope-budgeting schema.
--
-- Design rule (do not break): balances, rollover and investment gains are
-- NEVER stored. They are derived from `transactions` / `invest_events` on
-- every request, so editing history automatically corrects every chart.
--
-- The `source` column on transactions exists so a future Telegram/receipt
-- bot can write rows with source='receipt' without any schema change.

CREATE TABLE IF NOT EXISTS wallets (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  icon          TEXT    NOT NULL DEFAULT '💰',
  color         TEXT    NOT NULL DEFAULT '#2a78d6',
  monthly_alloc REAL    NOT NULL DEFAULT 0,   -- planned funding per month
  sort_order    INTEGER NOT NULL DEFAULT 0,
  -- Savings goal (optional): progress = current balance vs target_amount,
  -- derived like everything else. target_date is informational ("by May").
  target_amount REAL,
  target_date   TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id        INTEGER PRIMARY KEY,
  wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  date      TEXT    NOT NULL,                 -- ISO 'YYYY-MM-DD'
  payee     TEXT    NOT NULL DEFAULT '',
  amount    REAL    NOT NULL,                 -- < 0 spending, > 0 funding
  note      TEXT    NOT NULL DEFAULT '',
  source    TEXT    NOT NULL DEFAULT 'manual' -- manual|receipt|transfer|salary|income
);
CREATE INDEX IF NOT EXISTS idx_tx_wallet_date ON transactions(wallet_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_date        ON transactions(date);

-- A transfer is recorded here for the audit trail AND mirrored as two
-- transactions (one negative, one positive, source='transfer') so wallet
-- balances stay purely derived from the transactions ledger.
CREATE TABLE IF NOT EXISTS transfers (
  id          INTEGER PRIMARY KEY,
  date        TEXT    NOT NULL,
  from_wallet INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  to_wallet   INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  amount      REAL    NOT NULL
);

-- Income is its own ledger: money earned, with a free-text reason.
-- Allocating income to wallets creates separate funding transactions;
-- income that is not (yet) allocated simply has no matching transactions.
CREATE TABLE IF NOT EXISTS income (
  id     INTEGER PRIMARY KEY,
  date   TEXT NOT NULL,
  amount REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT 'Other'
);
CREATE INDEX IF NOT EXISTS idx_income_date ON income(date);

-- Receipt images, stored as blobs INSIDE the database file so the complete
-- financial record (numbers + proof) is one portable file. One per
-- transaction; re-uploading replaces it.
CREATE TABLE IF NOT EXISTS receipts (
  id             INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  filename       TEXT NOT NULL DEFAULT 'receipt.jpg',
  mime           TEXT NOT NULL DEFAULT 'image/jpeg',
  data           BLOB NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS holdings (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  kind       TEXT    NOT NULL DEFAULT 'Other', -- ETF|Stock|Crypto|Fund|Cash|Other
  wallet_id  INTEGER REFERENCES wallets(id) ON DELETE SET NULL, -- optional link to Investing wallet
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Tiny key/value store for app state (e.g. the paired Telegram chat id).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Market watchlist: symbols the user tracks with an alert strategy.
-- Prices are never stored — fetched live (Yahoo Finance) and cached in memory.
CREATE TABLE IF NOT EXISTS tickers (
  id         INTEGER PRIMARY KEY,
  symbol     TEXT NOT NULL UNIQUE,       -- Yahoo symbol: AAPL, VWCE.DE, BTC-EUR
  label      TEXT NOT NULL DEFAULT '',
  strategy   TEXT NOT NULL DEFAULT 'drop', -- drop|rise|below|above|near_52w_low
  threshold  REAL NOT NULL DEFAULT 5,      -- % for drop/rise/near_52w_low, price for below/above
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Alerts fired by the strategies. UNIQUE keeps one alert per ticker per
-- condition per day (INSERT OR IGNORE dedupes the 5-minute poll).
CREATE TABLE IF NOT EXISTS alerts (
  id        INTEGER PRIMARY KEY,
  ticker_id INTEGER NOT NULL REFERENCES tickers(id) ON DELETE CASCADE,
  date      TEXT NOT NULL,
  message   TEXT NOT NULL,
  seen      INTEGER NOT NULL DEFAULT 0,
  UNIQUE(ticker_id, date, message)
);

-- Budget alerts pushed to Telegram (wallet nearly used up / overspent).
-- UNIQUE = one alert per wallet per month per level; INSERT OR IGNORE
-- makes the after-each-mutation check idempotent.
CREATE TABLE IF NOT EXISTS budget_alerts (
  id        INTEGER PRIMARY KEY,
  wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  month     TEXT NOT NULL,               -- 'YYYY-MM'
  level     TEXT NOT NULL,               -- 'near' | 'over'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(wallet_id, month, level)
);

CREATE TABLE IF NOT EXISTS invest_events (
  id         INTEGER PRIMARY KEY,
  holding_id INTEGER NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
  date       TEXT    NOT NULL,
  type       TEXT    NOT NULL,  -- contribution | withdrawal | valuation
  amount     REAL    NOT NULL,  -- valuation = total market value snapshot, others = money moved
  note       TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ie_holding_date ON invest_events(holding_id, date);
