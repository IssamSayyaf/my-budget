// Local-only API server. Binds to 127.0.0.1 on purpose — nothing is exposed
// beyond this laptop, and there is no auth because there is no network.
// The one exception to "local-only" is the optional AI assistant (ai.js),
// which calls the Anthropic API when the user chats with it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

// Load server/.env (AI + port settings) before other imports read
// process.env, then the project-root .env (Telegram settings live there)
// without overriding anything already set. Missing files are fine.
const here = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(here, '..', '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
const rootEnv = path.join(here, '..', '..', '.env');
if (fs.existsSync(rootEnv)) {
  for (const line of fs.readFileSync(rootEnv, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const [{ default: routes }, { default: aiRoutes }, markets, telegram, { DB_PATH }, backups] = await Promise.all([
  import('./routes.js'),
  import('./ai.js'),
  import('./markets.js'),
  import('./telegram.js'),
  import('./db.js'),
  import('./backups.js'),
]);

const PORT = process.env.PORT || 4000;
const app = express();

// 25mb: receipt photos travel as base64 JSON.
app.use(express.json({ limit: '25mb' }));
app.use('/api', routes);
app.use('/api', aiRoutes);
app.use('/api', markets.default);
markets.startPolling(); // evaluates watchlist strategies every 5 minutes
// The Telegram bot shares the assistant brain. Skipped in test runs
// (BUDGET_DB_PATH set) so the verify suite never touches the real bot.
if (!process.env.BUDGET_DB_PATH) telegram.startTelegram();
// Daily safety copy of the database (skipped for verify's throwaway DB).
if (!process.env.BUDGET_DB_PATH) backups.startBackups();

// Serve the built client (client/dist) when it exists, so the systemd
// service alone runs the whole app at :4000. Vite dev (:5173) still proxies
// /api here for development; run `npm run build` in client/ after UI changes.
const dist = path.join(here, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
}

// Uniform JSON errors (bad JSON bodies, unexpected throws).
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'internal error' });
});

// Binds to 127.0.0.1 by default (see the file header). The one override is
// HOST, used inside the Docker image so the process is reachable from the
// container's network namespace — the compose file still only publishes the
// port to 127.0.0.1 on the *host*, so nothing changes for the outside world.
// displayHost is purely cosmetic: it makes the log line always print the
// address you should actually browse to, even when internally bound to
// 0.0.0.0 inside a container.
const HOST = process.env.HOST || '127.0.0.1';
const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;

app.listen(PORT, HOST, () => {
  console.log(`budget API on http://${displayHost}:${PORT}  (db: ${DB_PATH})`);
});