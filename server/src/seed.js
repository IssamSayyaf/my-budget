// Seed: starter wallets ONLY — no sample history. The ledger starts empty
// so real record-keeping begins fresh (from August 2026 onward).
//
// These are just starting envelopes: rename, recolor, re-allocate or delete
// them in the app, and add your own (Car, Gym, ...) any time — no code needed.
//
// Colors come from a colorblind-safe categorical palette, assigned in its
// validated order.
import db, { DB_PATH } from './db.js';

const walletCount = db.prepare('SELECT COUNT(*) AS n FROM wallets').get().n;
if (walletCount > 0) {
  console.log(`Database already has ${walletCount} wallets — nothing to do.`);
  console.log('(Delete server/data/budget.db and re-run to start over.)');
  process.exit(0);
}

const starters = [
  //  name             icon   color      monthly allocation
  ['Rent',          '🏠', '#2a78d6', 900],
  ['Groceries',     '🛒', '#1baf7a', 400],
  ['Family-Syria',  '❤️', '#eda100', 300],
  ['Travel',        '✈️', '#008300', 150],
  ['Hobbies',       '🎨', '#4a3aa7', 100],
  ['Subscriptions', '📺', '#e34948', 60],
  ['Investing',     '📈', '#e87ba4', 290],
];

const ins = db.prepare(
  'INSERT INTO wallets (name, icon, color, monthly_alloc, sort_order) VALUES (?, ?, ?, ?, ?)'
);
db.transaction(() => {
  starters.forEach(([name, icon, color, alloc], i) => ins.run(name, icon, color, alloc, i));
})();

console.log(`Seeded ${starters.length} starter wallets into ${DB_PATH}`);
console.log('No transactions were created — your history starts when you do.');
