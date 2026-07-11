#!/usr/bin/env bash
# One-command run (Linux/macOS): installs on first use, then serves the app.
set -e
cd "$(dirname "$0")"

command -v node >/dev/null || { echo "Please install Node.js 20+ first: https://nodejs.org"; exit 1; }

[ -d server/node_modules ] && [ -d client/dist ] || npm run setup
[ -f .env ] || cp .env.example .env

echo
echo "  My Budget → http://127.0.0.1:4000"
echo "  (config lives in .env — add your Telegram token there if you want the bot)"
echo
(sleep 2 && xdg-open http://127.0.0.1:4000 >/dev/null 2>&1 || true) &
npm start
