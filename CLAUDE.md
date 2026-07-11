# CLAUDE.md

Self-hosted personal finance app (envelope budgeting + investments). All data
lives in one SQLite file on this laptop; there is no cloud, no auth, and the
API binds to 127.0.0.1 only. Keep it that way — the sole sanctioned exception
is `server/src/ai.js` (the opt-in Claude assistant, below).

## Commands

| What | Where | Command |
|---|---|---|
| API dev server (port 4000) | `server/` | `npm run dev` |
| Seed starter wallets | `server/` | `npm run seed` (no-op if wallets exist) |
| Verify derived math (throwaway DB) | `server/` | `npm run verify` |
| Frontend dev (port 5173, proxies /api) | `client/` | `npm run dev` |
| Frontend build check | `client/` | `npm run build` |

No test framework — `server/scripts/verify.mjs` is the test suite; it boots
the real server on port 4599 with `BUDGET_DB_PATH` pointing at a temp file.

In normal use the app runs as a **systemd user service** (`budget.service`,
lingering enabled): API + Telegram bot + the built client served statically
at http://127.0.0.1:4000 (index.js serves `client/dist` when it exists).
After changing server code: `systemctl --user restart budget`. After client
changes: `npm run build` in client/ (the service serves the new dist
immediately). Logs: `journalctl --user -u budget -f`.

## Architecture

- `server/src/schema.sql` — tables: wallets, transactions, transfers, income,
  holdings, invest_events, budget_alerts. Ledgers only; **no balance columns
  anywhere**. Wallets carry optional `target_amount`/`target_date` (savings
  goal — progress is derived as `goalPct`, never stored). Additive column
  migrations live in db.js (PRAGMA table_info guard). (A `reservations`
  table may exist in older DB files from a removed "booking" feature —
  ignore it.)
- `server/src/compute.js` — THE invariant of this codebase: every displayed
  number (spent, rollover, remaining, total balance, basis, value, gain,
  chart series) is derived from the ledgers at request time. Never store a
  computed balance; editing history must retroactively correct all charts.
- `server/src/routes.js` — REST under `/api`. Routes validate, write ledger
  rows, and return derived data. All money output passes through `r2()`
  (round to cents) so float artifacts never reach the client.
- `client/src/` — React + Recharts. `App.jsx` holds `month` + a `version`
  counter bumped after every mutation; views refetch on it (that is the
  "charts recompute automatically" mechanism — keep new mutations wired to
  `refresh()`).
- `client/vite.config.js` proxies `/api` → `127.0.0.1:4000`; never hardcode
  API URLs in components.
- `server/src/ai.js` — Claude assistant via the **Claude Code CLI in
  headless mode** (`claude -p --output-format json`, command from
  `CLAUDE_CLI_CMD`, optional `--model` from `AI_MODEL`; reuses the user's
  `claude` login — deliberately NO API key / SDK). Each user message carries
  a fresh `<financial-data>` snapshot; Claude answers a strict JSON protocol
  `{reply, actions[]}`. **Actions never execute directly** — they return to
  the browser as an approval card, and `/api/ai/execute` runs only approved
  ones via the app's own REST endpoints (same validation as manual entry).
  Conversation continuity = CLI `--resume <session_id>` (held client-side).
  Receipt photos are written to `server/data/ai-inbox/` and read by the CLI
  with its Read tool (the only allowed tool). Keep any new write capability
  behind the approval gate.
- The assistant has a second backend: **Ollama** (`OLLAMA_URL`,
  `OLLAMA_MODEL` default llama3.1:8b) — fully local, no vision, sessions held
  in-memory (`ol-` prefixed ids). Same JSON protocol and approval gate;
  chosen per request via `backend` ('claude'|'ollama').
- `server/src/backups.js` — daily DB safety copy to `<data>/backups/auto-*.db`
  on start + every 6h, keeps 30 (month-reset backups are kept forever).
- `server/src/budget-alerts.js` — after every wallet-draining mutation,
  routes.js calls `checkBudgetAlerts()`: 'near' (≥80% of rollover+funded
  used) and 'over' (remaining < 0), deduped once per wallet/month/level via
  budget_alerts UNIQUE + INSERT OR IGNORE. Delivery is a registered callback
  (telegram.js registers its owner-send) so there is no import cycle.
- `server/src/report.js` — Excel reports (exceljs; charts drawn as SVG and
  rasterized locally with @resvg/resvg-js — keep emoji out of chart labels,
  resvg has no colour-emoji font). GET /api/report/monthly/:month and
  /api/report/yearly/:year; `monthlyReportFile`/`yearlyReportFile` return
  {filename, buffer} for the bot. Chart colors mirror client/src/theme.js.
- `server/src/markets.js` — watchlist (`tickers`/`alerts` tables). Quotes
  from Yahoo Finance's public chart endpoint (5-min in-memory cache; only
  the symbol leaves the machine). Strategies: drop/rise (% day move),
  below/above (price level), near_52w_low (%). A 5-min poll plus every
  GET /api/tickers evaluates strategies; alerts dedupe via
  UNIQUE(ticker_id, date, message) + INSERT OR IGNORE.
  GET /api/tickers/:id/history = yearly total return (adjclose) + dividends
  per share (Yahoo `events=div`). The client polls /api/alerts every minute
  (App.jsx) for the 🔔 badge and desktop notifications.
- Receipts are blobs in the `receipts` table (one per transaction, upsert on
  re-upload), uploaded as base64 JSON (body limit 25mb), served by
  GET /api/receipts/:id. The client downscales photos to ~1600px first
  (`client/src/image.js`). A photo sent in the Assistant chat is attached to
  the transaction created from it after approval (Assistant.jsx).

## Domain rules (from the spec — do not change casually)

- transactions.amount: `< 0` spending, `> 0` funding. `source` ∈
  manual | receipt | transfer | salary | income | cash.
- The pocket (UI name for the unallocated cash pool) = Σ income − Σ positive
  non-transfer tx + Σ returns (negative tx with `source='cash'`, written by
  POST /api/return). `cashPool(asOfMonth)` bounds it to a month's end —
  dashboard and /api/cash?month use it so PAST MONTHS ARE PURE SNAPSHOTS
  (future entries never leak backwards; keep this invariant for any new
  derived figure). Returns and transfers are excluded from every "spending"
  figure; `totalMoney = cash + totalBalance`. Income rows may be NEGATIVE
  (cash corrections, reason "Adjustment", `distribute:'none'` only) and are
  editable via PUT /api/income/:id — editing changes cash, never wallets.
- Wallet spent (month) = −sum(negative tx in month); rollover = net of ALL tx
  strictly before the month; remaining = rollover + funded − spent.
- A transfer = 1 `transfers` row + 2 mirrored transactions (`source=
  'transfer'`). Dashboard spending EXCLUDES transfer rows (moving money isn't
  an expense); wallet-level figures include them (that's how balances move).
- Holding basis = contributions − withdrawals; value = latest valuation
  on/before the date, else basis. A valuation wins over later cash flows
  until the next valuation is logged (documented assumption).
- Overdrawing transfer → HTTP 409 with `{warning}`; client confirms and
  retries with `force: true`.
- Wallet history rows carry `balance_after` — the running cash left in the
  wallet after each transaction, accumulated oldest-first at request time.
- GET /api/months/:month/summary + POST /api/months/:month/reset = month
  reset: deletes every row dated in that month across all four ledgers
  (receipts cascade) AFTER writing a full DB backup via `db.backup()` to
  `<data>/backups/`. If the backup fails, nothing is deleted. UI:
  ResetMonthDialog (checkbox-confirmed, shows the preview counts).
- POST /api/months/start {month, allocations, force} funds wallets with
  transactions dated `<month>-01` drawn from the pocket (409 warning when
  it exceeds it). No UI button calls it anymore (removed at the user's
  request) — only the assistant's fund_month action. Rollover itself needs
  NO action — it's inherent to the derived model; don't invent
  snapshot/carryover rows or re-add a "new month" button.
- GET /api/series?from=YYYY-MM&to=YYYY-MM = balance + income/spending +
  net-worth series over a custom range (capped at 120 months) — powers the
  charts' Custom selector. Net worth = cash + wallet balances + portfolio
  value per month-end (`netWorthForMonths`, snapshot-pure like everything
  else); the dashboard payload carries a 12-month `netWorthSeries` for the
  stacked-area chart in Dashboard.jsx.
- `server/src/telegram.js` — Telegram bot (long polling, no deps). Reuses
  ai.js's exported assistantTurn/executeActions/assistantResume, so it has
  the same brain and the same approval gate (YES/NO replies). Extra
  commands: /budget (model-free summary), /report [YYYY-MM|YYYY] (Excel via
  sendDocument). A monthly wrap-up (summary + Excel, plus the yearly file in
  January) goes out on the 1st — or the next hour the laptop is awake —
  guarded by settings.last_report_month; copies land in `<data>/reports/`. Owner = env
  TELEGRAM_CHAT_ID if set, else auto-paired: the FIRST chat that messages
  the bot is stored in settings.telegram_chat_id and becomes the only chat
  it answers (delete that row to re-pair). Env comes from server/.env, then
  the project-root .env (non-overriding). Disabled when BUDGET_DB_PATH is
  set so the verify suite never touches the real bot.
- The assistant's system prompt (ai.js) is a personal-finance specialist:
  app mechanics (incl. automatic rollover), coaching heuristics (savings
  rate, 50/30/20, emergency fund, DCA), and an action catalog that also
  covers fund_month, update_wallet and watch_symbol. Its snapshot includes
  12-month series and live watchlist quotes (via markets.getQuote).

## Conventions

- ES modules everywhere (`"type": "module"`).
- Dates are ISO strings (`YYYY-MM-DD`), months `YYYY-MM` — compared as text
  in SQL, so keep them zero-padded.
- Wallet/chart colors come from the validated colorblind-safe palette in
  `client/src/theme.js`, assigned in its fixed order.
- The user's ledger intentionally starts EMPTY (recording begins August
  2026); don't add sample transactions to the seed.
- Planned future feature: a local Telegram/Ollama receipt bot inserting
  transactions with `source='receipt'` — don't break that path.
