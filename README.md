# 💶 My Budget — self-hosted personal finance

Envelope budgeting + investments on your own computer. React + Vite frontend,
Node + Express backend, **one SQLite file** on disk — numbers, receipt photos
and all. No cloud, no account, no tracking: **everything stays local**, with
two strictly opt-in exceptions (a Telegram bot you create yourself, and an AI
assistant — details below).

**Contributions are very welcome — this project is looking for people to help
develop it.** See [CONTRIBUTING.md](CONTRIBUTING.md) for the three rules of
the codebase and the [open issues](../../issues) for wanted features
(recurring transactions, CSV import, multi-currency, dark mode,
translations, Docker…) — several are labeled `good first issue`.
MIT licensed.

## Screenshots

**Dashboard** — month KPIs, spending donut, balance and net-worth charts,
one-click Excel reports:

![Dashboard](docs/screenshots/dashboard.png)

**Wallets** — envelopes with allocation / funded / spent / rollover and
automatic month-to-month carryover:

![Wallets](docs/screenshots/wallets.png)

**Assistant** — chat about your money (Claude or a 100% local Ollama model);
every action it proposes needs your approval:

![Assistant](docs/screenshots/assistant.png)

## Quick start

You need [Node.js 20+](https://nodejs.org). Then:

**Linux / macOS**
```bash
./run.sh
```

**Windows** — double-click **`run.bat`** (or run it in a terminal).

Both do the same thing: install dependencies (first run only), build the web
app, create starter wallets, copy `.env.example` → `.env`, and serve
everything at **http://127.0.0.1:4000**. Your ledger starts empty — charts
fill in as you record.

<details>
<summary>Manual / development setup</summary>

```bash
npm run setup        # install server + client deps, build UI, seed wallets
npm start            # serve app + API on http://127.0.0.1:4000

# For development with hot reload instead:
npm run dev:server   # API on :4000
npm run dev:client   # Vite on :5173, proxies /api to :4000
npm run verify       # test suite (46 checks against a throwaway DB)
```

To run it permanently on Linux (start at boot, restart on crash), see
[`deploy/budget.service.example`](deploy/budget.service.example). On Windows,
register `run.bat` in Task Scheduler ("At log on").
</details>



## Docker

Run the application using Docker Compose:

```bash
docker compose up --build
```

The application will be available at:

```
http://127.0.0.1:4000
```

### Persistent data

The SQLite database and backups are stored in a persistent Docker volume.

The application configuration is read from the local `.env` file.

Stop the application with:

```bash
docker compose down
```

## Configuration — one file: `.env`

All personal settings live in a single `.env` file at the project root
(created from [`.env.example`](.env.example), **never committed** — it's in
`.gitignore`). Everything is optional; the app runs with an empty file.

| Variable | What it does | Default |
|---|---|---|
| `TELEGRAM_TOKEN` | Bot token from [@BotFather](https://t.me/BotFather). Unset = bot disabled | — |
| `TELEGRAM_CHAT_ID` | Optional owner override; normally auto-paired (first chat wins) | auto |
| `TELEGRAM_AI_BACKEND` | Bot brain: `claude` (vision, reads receipts) or `ollama` (100% local, text only) | `claude` |
| `CLAUDE_CLI_CMD` | Command for the Claude Code CLI | `claude` |
| `AI_MODEL` | Model passed to the CLI | CLI default |
| `OLLAMA_URL` / `OLLAMA_MODEL` | Local Ollama backend for the in-app assistant | `localhost:11434` / `llama3.1:8b` |
| `PORT` | API port | `4000` |

## What's inside

- **Dashboard** — income / spent / net saved / pocket / total money tiles,
  spending donut, balance-over-time, income-vs-spending bars with net line,
  **net worth chart** (pocket + wallets + investments stacked, with the
  total on top), investment summary. Time charts: 6m / 12m / custom range.
- **Wallets (envelopes)** — allocation, funded, spent, rollover, remaining;
  red when overspent. Add money (auto-distribute by allocation, allocate
  manually, or keep it in the pocket), move between wallets (overdraw warns
  first), reorder/recolor/delete freely. History shows the cash left after
  every transaction.
- **🎯 Savings goals** — give any wallet a target amount and date ("€2,000
  by May") and it shows a progress bar. Perfect for tax provisions,
  vacations, emergency funds.
- **👛 Pocket** — unallocated income stays visible as your pocket; money
  returned from wallets goes back to it and is never counted as spending.
- **Investments** — holdings with contribution / withdrawal / valuation
  events; basis, value, gain % derived; growth chart.
- **Receipts** — attach a photo to any transaction; stored inside the
  SQLite file so proof travels with the data.
- **Markets** — a watchlist with live quotes (Yahoo Finance — only the
  ticker symbol ever leaves your machine), alert strategies (% drop/rise,
  price levels, near 52-week low), and per-symbol history with yearly total
  return + dividends per share.
- **📊 Excel reports** — one click (or one Telegram command) exports a full
  workbook for any month or year: KPI overview, charts rendered locally,
  and every ledger as a sheet. Generated automatically every month.
- **Automatic backups** — a dated copy of the database every day (30 kept),
  plus a safety backup before any destructive action.

## The Telegram bot (optional)

Create a bot with @BotFather, put the token in `.env`, restart, and message
it once — the first chat is paired as owner and everyone else is ignored
forever. Then, from anywhere:

- *"How is my budget?"* — answers with your real numbers
- *"12.50 groceries at Lidl"* — proposes the transaction, records on **YES**
- **Send a receipt photo** — it reads it, proposes the spend, attaches the
  photo to the transaction after you approve
- `/budget` — instant summary (no AI) · `/report` — Excel report of any
  month or year · `/new` — fresh conversation
- **Pushes to you:** wallet nearly-used-up / overspent warnings, and on the
  1st of each month a wrap-up + the full Excel report (yearly report each
  January)

Every data change requires your YES first. Long polling — works behind NAT,
no open ports.

## The AI assistant (optional)

The Assistant tab (and the Telegram bot) can use two interchangeable brains:

- 🧠 **Claude** — via the Claude Code CLI in headless mode, reusing your
  existing `claude` login (no API key). Smartest; the only one that reads
  receipt photos. *This sends your chat + a snapshot of your budget data to
  Anthropic.* Never open the tab / configure the bot, and nothing leaves.
- 🏠 **Ollama** — a local model, 100% offline, text only.

Either way, actions the AI proposes show an **approval card first** — nothing
executes until you approve, and then only through the same validated REST
endpoints as manual entry.

## Design rules (the soul of the codebase)

- **Nothing is snapshotted.** Every balance, rollover and gain is computed
  from the ledgers on every request — editing an old transaction corrects
  all history and charts retroactively.
- **Transfers are not spending.** Mirrored ledger rows move balances;
  spending charts exclude them.
- **Past months are pure snapshots.** Nothing recorded later leaks backwards.
- **Month-to-month is automatic.** Unspent money simply rolls over — there
  is no "close the month" button.
- **Money is rounded to 2 decimals at the API boundary.**
- **⟲ Reset month** previews what it deletes and writes a full DB backup
  first.

Architecture map: [CLAUDE.md](CLAUDE.md) — written for AI coding agents,
equally useful for humans.

## Verifying the math

```bash
npm run verify
```

Boots the real server against a throwaway database and asserts 46
hand-computed checkpoints (rollover math, transfer mirroring, valuation
gains, snapshot purity, rounding). Your real data is never touched.

## License

[MIT](LICENSE)
