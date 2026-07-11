// Single SQLite file on disk — the whole app's state lives here.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

// BUDGET_DB_PATH lets the verify script run against a throwaway file
// without touching the real ledger.
export const DB_PATH = process.env.BUDGET_DB_PATH || path.join(dataDir, 'budget.db');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));

// Migrations for DB files created before a column existed (CREATE TABLE IF
// NOT EXISTS never alters an existing table). Additive and idempotent.
const walletCols = db.prepare('PRAGMA table_info(wallets)').all().map((c) => c.name);
if (!walletCols.includes('target_amount')) db.exec('ALTER TABLE wallets ADD COLUMN target_amount REAL');
if (!walletCols.includes('target_date')) db.exec('ALTER TABLE wallets ADD COLUMN target_date TEXT');

export default db;
