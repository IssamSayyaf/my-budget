# Contributing

Thanks for helping! This is a small, sharp codebase — you can read all of it
in an afternoon. Two commands set you up:

```bash
npm run setup                       # installs server + client, builds the UI
npm run dev:server                  # API on :4000 (terminal 1)
npm run dev:client                  # Vite dev UI on :5173 (terminal 2)
```

Before opening a PR:

```bash
npm run verify   # the test suite — 46 checks over the real HTTP API
npm run build    # the client must compile
```

## The three rules of this codebase

1. **Never store a computed number.** Balances, rollover, gains, chart
   series — everything is derived from the ledger tables at request time
   (`server/src/compute.js`). If your feature needs a "balance column",
   rethink it. This is what makes editing history retroactively fix every
   chart, and it's non-negotiable.
2. **Local only.** The API binds to 127.0.0.1; data never leaves the machine.
   The allowed exceptions: Yahoo Finance quotes (ticker symbols only),
   Telegram (the user's own bot), and the opt-in AI assistant.
3. **The AI never writes directly.** Anything an assistant proposes goes
   through the approval gate (approval card in the web app, YES/NO in
   Telegram) and then through the same REST endpoints as manual entry.

`CLAUDE.md` is the maintained architecture map — read it first (it's written
for AI coding agents, which makes it a great human onboarding doc too).

## Ideas that would be welcome

- Recurring transactions (rent, subscriptions) proposed via the approval gate
- Bank statement CSV import with duplicate detection
- Multi-currency support
- Translations of the UI
- Dark mode
- More alert strategies for the Markets watchlist
- Docker packaging

Open an issue to discuss before building anything large.
