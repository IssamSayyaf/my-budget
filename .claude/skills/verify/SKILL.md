---
name: verify
description: Verify the budget app's derived-calculation rules end-to-end after changing server code (compute.js, routes.js, schema.sql) or before committing.
---

# Verify the derived math

```bash
cd server && npm run verify
```

This boots the REAL server (`src/index.js`) on port 4599 with
`BUDGET_DB_PATH` pointed at a temp file — the user's `server/data/budget.db`
is never touched — and asserts, over the real HTTP API:

1. Wallet `remaining = rollover + funded − spent` at two hand-computed
   checkpoints (June/July fixtures).
2. A transfer moves both wallet balances and writes mirrored
   `source='transfer'` ledger rows; overdrawing answers 409 until forced.
3. Non-salary income shows up in the by-reason breakdown; salary
   auto-distributes proportionally to monthly allocations.
4. A valuation event updates gain, gain % and the growth series; a
   withdrawal reduces basis but keeps the last valuation as value.
5. Editing/deleting an old transaction moves the historical balance curve
   (proves values are derived, never snapshotted).
6. `0.1 + 0.2` style sums come back as exactly `0.3` (2-decimal rounding).

All 17 checks must pass. If you changed client code too, also run
`cd client && npm run build` to catch compile errors, then use the
`run-app` skill and exercise the changed flow in the browser/API.

Expected output ends with: `ALL CHECKS PASSED: 17 passed, 0 failed`.
