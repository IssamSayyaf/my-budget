// Automatic daily backups of the one SQLite file that holds everything.
// A dated copy goes to <data>/backups/auto-YYYY-MM-DD.db — at most one per
// day, checked on start and every 6 hours (laptops sleep; a fixed 24h timer
// can drift past whole days). Only auto-* files are pruned; the month-reset
// safety copies (budget-before-reset-*) are kept forever.
import fs from 'node:fs';
import path from 'node:path';
import db, { DB_PATH } from './db.js';

const KEEP = 30; // days of daily backups

const backupDir = path.join(path.dirname(DB_PATH), 'backups');

async function backupToday() {
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(backupDir, `auto-${today}.db`);
  if (fs.existsSync(file)) return;
  fs.mkdirSync(backupDir, { recursive: true });
  await db.backup(file);
  const old = fs.readdirSync(backupDir)
    .filter((f) => /^auto-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort()
    .slice(0, -KEEP);
  for (const f of old) fs.unlinkSync(path.join(backupDir, f));
  console.log(`backup: wrote ${file}`);
}

export function startBackups() {
  const run = () => backupToday().catch((err) => console.error('backup failed:', err.message));
  run();
  setInterval(run, 6 * 3600 * 1000);
}
