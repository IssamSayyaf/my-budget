---
name: run-app
description: Launch the budget app locally (Express API + Vite dev server) and smoke-test it. Use when asked to run, start, or check the app.
---

# Run the budget app

Two processes, both local-only:

```bash
# API (port 4000) — from server/
cd server && npm run dev

# Frontend (port 5173) — from client/, second terminal
cd client && npm run dev
```

Run each in the background from its OWN directory (`npx vite` from the wrong
cwd silently serves the wrong root). Then smoke-test through the proxy:

```bash
curl -s http://localhost:5173/api/wallets | head -c 300   # JSON wallet list
curl -s http://localhost:5173/ | grep -o '<title>.*</title>'  # "My Budget"
```

- Empty DB? `cd server && npm run seed` creates the 7 starter wallets
  (no-op when wallets already exist).
- Port 5173/4000 busy: `fuser -k 5173/tcp 4000/tcp`. Do NOT `pkill -f vite` —
  the pattern can match your own shell.
- The app is done loading when `/api/dashboard?month=YYYY-MM` returns JSON
  through port 5173.
