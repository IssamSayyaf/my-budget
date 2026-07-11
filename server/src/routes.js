// REST routes. Thin: validate input, write ledger rows, return derived data
// from compute.js. No balance is ever written — only ledger entries.
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import db, { DB_PATH } from './db.js';
import {
  r2, currentMonth, monthBounds,
  walletSummaries, walletBalance, cashPool,
  incomeBreakdown, investmentsOverview, dashboard, seriesForRange,
} from './compute.js';
import { checkBudgetAlerts } from './budget-alerts.js';
import { monthlyReportFile, yearlyReportFile } from './report.js';

const router = Router();

const bad = (res, msg) => res.status(400).json({ error: msg });
const isMoney = (v) => typeof v === 'number' && Number.isFinite(v);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const monthOf = (req) =>
  /^\d{4}-\d{2}$/.test(req.query.month ?? '') ? req.query.month : currentMonth();

// ---------------------------------------------------------------- dashboard

router.get('/dashboard', (req, res) => res.json(dashboard(monthOf(req))));

// Time-series over a custom month range (the charts' "Custom" selector).
router.get('/series', (req, res) => {
  const { from, to } = req.query;
  if (!/^\d{4}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}$/.test(to ?? '')) {
    return bad(res, 'from and to must be YYYY-MM');
  }
  if (from > to) return bad(res, 'from must not be after to');
  res.json(seriesForRange(from, to));
});

// ------------------------------------------------------------------ reports

const sendXlsx = (res, { filename, buffer }) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
};

// Full Excel report (KPIs, charts, every ledger) for one month or one year.
router.get('/report/monthly/:month', async (req, res, next) => {
  if (!/^\d{4}-\d{2}$/.test(req.params.month)) return bad(res, 'month must be YYYY-MM');
  try { sendXlsx(res, await monthlyReportFile(req.params.month)); } catch (e) { next(e); }
});

router.get('/report/yearly/:year', async (req, res, next) => {
  if (!/^\d{4}$/.test(req.params.year)) return bad(res, 'year must be YYYY');
  try { sendXlsx(res, await yearlyReportFile(Number(req.params.year))); } catch (e) { next(e); }
});

// ------------------------------------------------------------------ wallets

router.get('/wallets', (req, res) => res.json(walletSummaries(monthOf(req))));

// Savings goal fields: target_amount (> 0, or null to clear) and an
// optional target_date ('YYYY-MM' or 'YYYY-MM-DD') shown as "by May 2027".
const badGoal = (target_amount, target_date) => {
  if (target_amount != null && (!isMoney(target_amount) || target_amount <= 0)) return 'target_amount must be a positive number or null';
  if (target_date != null && !/^\d{4}-\d{2}(-\d{2})?$/.test(target_date)) return 'target_date must be YYYY-MM or YYYY-MM-DD';
  return null;
};

router.post('/wallets', (req, res) => {
  const { name, icon = '💰', color = '#2a78d6', monthly_alloc = 0,
          target_amount = null, target_date = null } = req.body;
  if (!name?.trim()) return bad(res, 'name is required');
  if (!isMoney(monthly_alloc) || monthly_alloc < 0) return bad(res, 'monthly_alloc must be a non-negative number');
  const goalErr = badGoal(target_amount, target_date);
  if (goalErr) return bad(res, goalErr);
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM wallets').get().m;
  const info = db.prepare(
    'INSERT INTO wallets (name, icon, color, monthly_alloc, sort_order, target_amount, target_date) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(name.trim(), icon, color, monthly_alloc, max + 1, target_amount, target_date);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/wallets/:id', (req, res) => {
  const w = db.prepare('SELECT * FROM wallets WHERE id = ?').get(req.params.id);
  if (!w) return res.status(404).json({ error: 'wallet not found' });
  const { name = w.name, icon = w.icon, color = w.color,
          monthly_alloc = w.monthly_alloc, sort_order = w.sort_order,
          target_amount = w.target_amount, target_date = w.target_date } = req.body;
  if (!name?.trim()) return bad(res, 'name is required');
  if (!isMoney(monthly_alloc) || monthly_alloc < 0) return bad(res, 'monthly_alloc must be a non-negative number');
  const goalErr = badGoal(target_amount, target_date);
  if (goalErr) return bad(res, goalErr);
  db.prepare(
    'UPDATE wallets SET name = ?, icon = ?, color = ?, monthly_alloc = ?, sort_order = ?, target_amount = ?, target_date = ? WHERE id = ?'
  ).run(name.trim(), icon, color, monthly_alloc, sort_order, target_amount, target_date, w.id);
  res.json({ ok: true });
});

// Reorder = swap sort_order with a neighbour (client sends the full new order).
router.post('/wallets/reorder', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids)) return bad(res, 'ids must be an array of wallet ids');
  const set = db.prepare('UPDATE wallets SET sort_order = ? WHERE id = ?');
  db.transaction(() => ids.forEach((id, i) => set.run(i, id)))();
  res.json({ ok: true });
});

// Deleting a wallet cascades its transactions — the client confirms first.
router.delete('/wallets/:id', (req, res) => {
  db.prepare('DELETE FROM wallets WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.get('/wallets/:id/transactions', (req, res) => {
  // Oldest-first to accumulate the running balance ("cash left after this
  // transaction"), then newest-first for display. Derived, never stored.
  // receipt_id lets the client show a "view receipt" link without loading blobs.
  const rows = db.prepare(`
    SELECT t.*, r.id AS receipt_id
    FROM transactions t
    LEFT JOIN receipts r ON r.transaction_id = t.id
    WHERE t.wallet_id = ? ORDER BY t.date, t.id
  `).all(req.params.id);
  let bal = 0;
  const withBalance = rows.map((t) => {
    bal += t.amount;
    return { ...t, amount: r2(t.amount), balance_after: r2(bal) };
  });
  res.json(withBalance.reverse());
});

// --------------------------------------------------------------------- cash

// The pocket (unallocated cash): earned money not sitting in any wallet.
// ?month=YYYY-MM shows it as of that month's end (past months are pure
// snapshots); without it, the all-time value.
router.get('/cash', (req, res) => {
  const m = /^\d{4}-\d{2}$/.test(req.query.month ?? '') ? req.query.month : null;
  res.json({ cash: cashPool(m) });
});

// Return money from a wallet back to the cash pool. Recorded as a negative
// transaction with source='cash', so it moves the balance but is never
// counted as spending. Mirrors the transfer flow: 409 + warning if it would
// push the wallet negative, retry with force=true to override.
router.post('/return', (req, res) => {
  const { wallet_id, amount, date, note = '', force = false } = req.body;
  const w = db.prepare('SELECT * FROM wallets WHERE id = ?').get(wallet_id);
  if (!w) return bad(res, 'unknown wallet_id');
  if (!isMoney(amount) || amount <= 0) return bad(res, 'amount must be positive');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  const bal = walletBalance(w.id);
  if (!force && bal - amount < 0) {
    return res.status(409).json({
      warning: `This would push "${w.name}" to ${r2(bal - amount)}. Confirm to proceed.`,
    });
  }
  const info = db.prepare(
    'INSERT INTO transactions (wallet_id, date, payee, amount, note, source) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(w.id, date, 'Returned to cash', -r2(amount), note, 'cash');
  checkBudgetAlerts();
  res.status(201).json({ id: info.lastInsertRowid, cash: cashPool() });
});

// ------------------------------------------------------------- transactions

router.post('/transactions', (req, res) => {
  const { wallet_id, date, payee = '', amount, note = '', source = 'manual' } = req.body;
  if (!db.prepare('SELECT id FROM wallets WHERE id = ?').get(wallet_id)) return bad(res, 'unknown wallet_id');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (!isMoney(amount) || amount === 0) return bad(res, 'amount must be a non-zero number');
  const info = db.prepare(
    'INSERT INTO transactions (wallet_id, date, payee, amount, note, source) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(wallet_id, date, payee, r2(amount), note, source);
  if (amount < 0) checkBudgetAlerts();
  res.status(201).json({ id: info.lastInsertRowid });
});

// Editing history is allowed on purpose: every balance/chart is derived,
// so a corrected old transaction corrects the past everywhere.
router.put('/transactions/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM transactions WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'transaction not found' });
  const { date = t.date, payee = t.payee, amount = t.amount, note = t.note } = req.body;
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (!isMoney(amount) || amount === 0) return bad(res, 'amount must be a non-zero number');
  db.prepare(
    'UPDATE transactions SET date = ?, payee = ?, amount = ?, note = ? WHERE id = ?'
  ).run(date, payee, r2(amount), note, t.id);
  checkBudgetAlerts();
  res.json({ ok: true });
});

router.delete('/transactions/:id', (req, res) => {
  db.prepare('DELETE FROM transactions WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ----------------------------------------------------------------- receipts

// Attach a receipt image to a transaction (base64 JSON body; re-upload
// replaces). Stored as a blob inside budget.db — proof travels with the data.
router.post('/transactions/:id/receipt', (req, res) => {
  const tx = db.prepare('SELECT id FROM transactions WHERE id = ?').get(req.params.id);
  if (!tx) return res.status(404).json({ error: 'transaction not found' });
  const { filename = 'receipt.jpg', mime = 'image/jpeg', data } = req.body;
  if (typeof data !== 'string' || data.length === 0) return bad(res, 'data must be a base64 string');
  if (!/^image\//.test(mime) && mime !== 'application/pdf') return bad(res, 'mime must be an image type or application/pdf');
  let buf;
  try {
    buf = Buffer.from(data, 'base64');
  } catch {
    return bad(res, 'data is not valid base64');
  }
  const info = db.prepare(`
    INSERT INTO receipts (transaction_id, filename, mime, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(transaction_id) DO UPDATE SET filename = excluded.filename,
      mime = excluded.mime, data = excluded.data, created_at = datetime('now')
  `).run(tx.id, filename, mime, buf);
  const row = db.prepare('SELECT id FROM receipts WHERE transaction_id = ?').get(tx.id);
  res.status(201).json({ id: row.id });
});

// Serve the image itself (used by the "view receipt" link).
router.get('/receipts/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'receipt not found' });
  res.setHeader('Content-Type', r.mime);
  res.setHeader('Content-Disposition', `inline; filename="${r.filename.replace(/"/g, '')}"`);
  res.send(r.data);
});

router.delete('/receipts/:id', (req, res) => {
  db.prepare('DELETE FROM receipts WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// -------------------------------------------------------------- month start

// "Move into the new month" in one step: fund wallets from the cash pool
// with funding transactions dated the 1st of that month. Unspent wallet
// money and cash already roll over automatically (they are derived from the
// whole ledger) — this endpoint covers the other half of the monthly
// routine: filling the envelopes for the month ahead.
// Body: { month: 'YYYY-MM', allocations: [{wallet_id, amount}], force }
router.post('/months/start', (req, res) => {
  const { month, allocations = [], force = false } = req.body;
  if (!/^\d{4}-\d{2}$/.test(month ?? '')) return bad(res, 'month must be YYYY-MM');
  if (!Array.isArray(allocations) || allocations.length === 0) return bad(res, 'allocations must be a non-empty array');
  for (const a of allocations) {
    if (!db.prepare('SELECT id FROM wallets WHERE id = ?').get(a.wallet_id)) return bad(res, 'unknown wallet in allocations');
    if (!isMoney(a.amount) || a.amount <= 0) return bad(res, 'allocation amounts must be positive');
  }
  const total = r2(allocations.reduce((s, a) => s + a.amount, 0));
  const cash = cashPool();
  // Funding beyond the cash pool is allowed, but only after confirmation.
  if (!force && total > cash) {
    return res.status(409).json({
      warning: `Funding ${r2(total)} exceeds your cash pool (${cash}) and would push cash to ${r2(cash - total)}. Confirm to proceed.`,
    });
  }
  const insTx = db.prepare(
    'INSERT INTO transactions (wallet_id, date, payee, amount, note, source) VALUES (?, ?, ?, ?, ?, ?)'
  );
  db.transaction(() => {
    for (const a of allocations) {
      insTx.run(a.wallet_id, `${month}-01`, 'Monthly funding', r2(a.amount), `month start ${month}`, 'manual');
    }
  })();
  res.status(201).json({ funded: total, cash: cashPool() });
});

// -------------------------------------------------------------- month reset

// What a reset of this month would delete — shown in the confirm dialog.
router.get('/months/:month/summary', (req, res) => {
  const month = req.params.month;
  if (!/^\d{4}-\d{2}$/.test(month)) return bad(res, 'month must be YYYY-MM');
  const count = (sql) => db.prepare(sql).get(month).n;
  res.json({
    month,
    transactions: count("SELECT COUNT(*) AS n FROM transactions WHERE substr(date,1,7) = ?"),
    transfers: count("SELECT COUNT(*) AS n FROM transfers WHERE substr(date,1,7) = ?"),
    income: count("SELECT COUNT(*) AS n FROM income WHERE substr(date,1,7) = ?"),
    invest_events: count("SELECT COUNT(*) AS n FROM invest_events WHERE substr(date,1,7) = ?"),
    receipts: db.prepare(`
      SELECT COUNT(*) AS n FROM receipts r
      JOIN transactions t ON t.id = r.transaction_id
      WHERE substr(t.date,1,7) = ?`).get(month).n,
  });
});

// Reset a month: delete EVERYTHING dated inside it (transactions + their
// receipts, transfers, income, investment events), returning the month to
// exactly its starting state — rollover from earlier months is untouched
// because balances are derived. A backup copy of the whole database file is
// written first, so even a mistaken reset is recoverable.
router.post('/months/:month/reset', async (req, res) => {
  const month = req.params.month;
  if (!/^\d{4}-\d{2}$/.test(month)) return bad(res, 'month must be YYYY-MM');
  const backupDir = path.join(path.dirname(DB_PATH), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = `budget-before-reset-${month}-${Date.now()}.db`;
  try {
    await db.backup(path.join(backupDir, backup));
  } catch (err) {
    return res.status(500).json({ error: `backup failed, nothing was deleted: ${err.message}` });
  }
  const deleted = db.transaction(() => ({
    transactions: db.prepare("DELETE FROM transactions WHERE substr(date,1,7) = ?").run(month).changes,
    transfers: db.prepare("DELETE FROM transfers WHERE substr(date,1,7) = ?").run(month).changes,
    income: db.prepare("DELETE FROM income WHERE substr(date,1,7) = ?").run(month).changes,
    invest_events: db.prepare("DELETE FROM invest_events WHERE substr(date,1,7) = ?").run(month).changes,
  }))();
  res.json({ month, deleted, backup });
});

// ----------------------------------------------------------------- transfer

router.post('/transfer', (req, res) => {
  const { from_wallet, to_wallet, amount, date, force = false } = req.body;
  const from = db.prepare('SELECT * FROM wallets WHERE id = ?').get(from_wallet);
  const to = db.prepare('SELECT * FROM wallets WHERE id = ?').get(to_wallet);
  if (!from || !to) return bad(res, 'unknown wallet');
  if (from.id === to.id) return bad(res, 'from and to wallets must differ');
  if (!isMoney(amount) || amount <= 0) return bad(res, 'amount must be positive');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');

  // Warn (409) if this would push the source wallet negative; the client
  // asks for confirmation and retries with force=true.
  const bal = walletBalance(from.id);
  if (!force && bal - amount < 0) {
    return res.status(409).json({
      warning: `This would push "${from.name}" to ${r2(bal - amount)}. Confirm to proceed.`,
    });
  }

  const amt = r2(amount);
  const result = db.transaction(() => {
    const tr = db.prepare(
      'INSERT INTO transfers (date, from_wallet, to_wallet, amount) VALUES (?, ?, ?, ?)'
    ).run(date, from.id, to.id, amt);
    const insTx = db.prepare(
      'INSERT INTO transactions (wallet_id, date, payee, amount, note, source) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insTx.run(from.id, date, `Transfer to ${to.name}`, -amt, `transfer #${tr.lastInsertRowid}`, 'transfer');
    insTx.run(to.id, date, `Transfer from ${from.name}`, amt, `transfer #${tr.lastInsertRowid}`, 'transfer');
    return tr.lastInsertRowid;
  })();
  checkBudgetAlerts();
  res.status(201).json({ id: result });
});

// ------------------------------------------------------------------- income

router.get('/income', (req, res) => res.json(incomeBreakdown(monthOf(req))));

// Body: { amount, date, reason, distribute: 'none'|'auto'|'manual',
//         allocations: [{wallet_id, amount}] (manual only) }
// 'auto' splits across wallets in proportion to monthly_alloc.
// Allocations become positive funding transactions; the income row itself is
// the earnings record (so the by-reason breakdown works even if unallocated).
router.post('/income', (req, res) => {
  const { amount, date, reason, distribute = 'none', allocations = [] } = req.body;
  // Negative amounts are allowed as cash corrections ("Adjustment"): they
  // lower the cash pool directly. They can't be distributed to wallets.
  if (!isMoney(amount) || amount === 0) return bad(res, 'amount must be a non-zero number');
  if (amount < 0 && distribute !== 'none') return bad(res, 'a negative adjustment cannot be distributed');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (!reason?.trim()) return bad(res, 'reason is required');

  const source = reason.trim().toLowerCase() === 'salary' ? 'salary' : 'income';
  let plan = [];
  if (distribute === 'auto') {
    const wallets = db.prepare('SELECT id, monthly_alloc FROM wallets WHERE monthly_alloc > 0 ORDER BY sort_order, id').all();
    const total = wallets.reduce((s, w) => s + w.monthly_alloc, 0);
    if (total <= 0) return bad(res, 'no wallet has a monthly allocation to distribute by');
    plan = wallets.map((w) => ({ wallet_id: w.id, amount: r2((w.monthly_alloc / total) * amount) }));
    // Cent-rounding can leave a remainder — pin the sum by adjusting the last share.
    const diff = r2(amount - plan.reduce((s, p) => s + p.amount, 0));
    plan[plan.length - 1].amount = r2(plan[plan.length - 1].amount + diff);
  } else if (distribute === 'manual') {
    for (const a of allocations) {
      if (!db.prepare('SELECT id FROM wallets WHERE id = ?').get(a.wallet_id)) return bad(res, 'unknown wallet in allocations');
      if (!isMoney(a.amount) || a.amount <= 0) return bad(res, 'allocation amounts must be positive');
    }
    const sum = r2(allocations.reduce((s, a) => s + a.amount, 0));
    if (sum > r2(amount)) return bad(res, 'allocations exceed the income amount');
    plan = allocations;
  }

  db.transaction(() => {
    db.prepare('INSERT INTO income (date, amount, reason) VALUES (?, ?, ?)')
      .run(date, r2(amount), reason.trim());
    const insTx = db.prepare(
      'INSERT INTO transactions (wallet_id, date, payee, amount, note, source) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const p of plan) insTx.run(p.wallet_id, date, reason.trim(), r2(p.amount), 'income allocation', source);
  })();

  res.status(201).json(incomeBreakdown(date.slice(0, 7)));
});

// Edit an earnings record. This changes the cash pool (cash = income −
// allocations + returns); wallet funding transactions already created from
// this income are separate ledger rows and stay as they are.
router.put('/income/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM income WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'income entry not found' });
  const { amount = row.amount, date = row.date, reason = row.reason } = req.body;
  if (!isMoney(amount) || amount === 0) return bad(res, 'amount must be a non-zero number');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (!reason?.trim()) return bad(res, 'reason is required');
  db.prepare('UPDATE income SET amount = ?, date = ?, reason = ? WHERE id = ?')
    .run(r2(amount), date, reason.trim(), row.id);
  res.json({ ok: true });
});

// Removes the earnings record only. Funding transactions it created are
// ordinary ledger rows the user can edit/delete individually in the wallet.
router.delete('/income/:id', (req, res) => {
  db.prepare('DELETE FROM income WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// -------------------------------------------------------------- investments

router.get('/investments', (req, res) => res.json(investmentsOverview()));

router.post('/holdings', (req, res) => {
  const { name, kind = 'Other', wallet_id = null } = req.body;
  if (!name?.trim()) return bad(res, 'name is required');
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM holdings').get().m;
  const info = db.prepare(
    'INSERT INTO holdings (name, kind, wallet_id, sort_order) VALUES (?, ?, ?, ?)'
  ).run(name.trim(), kind, wallet_id, max + 1);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/holdings/:id', (req, res) => {
  const h = db.prepare('SELECT * FROM holdings WHERE id = ?').get(req.params.id);
  if (!h) return res.status(404).json({ error: 'holding not found' });
  const { name = h.name, kind = h.kind, wallet_id = h.wallet_id } = req.body;
  if (!name?.trim()) return bad(res, 'name is required');
  db.prepare('UPDATE holdings SET name = ?, kind = ?, wallet_id = ? WHERE id = ?')
    .run(name.trim(), kind, wallet_id, h.id);
  res.json({ ok: true });
});

router.delete('/holdings/:id', (req, res) => {
  db.prepare('DELETE FROM holdings WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.get('/holdings/:id/events', (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM invest_events WHERE holding_id = ? ORDER BY date DESC, id DESC'
  ).all(req.params.id);
  res.json(rows.map((e) => ({ ...e, amount: r2(e.amount) })));
});

router.post('/invest-events', (req, res) => {
  const { holding_id, date, type, amount, note = '' } = req.body;
  if (!db.prepare('SELECT id FROM holdings WHERE id = ?').get(holding_id)) return bad(res, 'unknown holding_id');
  if (!isDate(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (!['contribution', 'withdrawal', 'valuation'].includes(type)) return bad(res, 'type must be contribution, withdrawal or valuation');
  if (!isMoney(amount) || amount < 0 || (amount === 0 && type !== 'valuation')) return bad(res, 'amount must be positive');
  const info = db.prepare(
    'INSERT INTO invest_events (holding_id, date, type, amount, note) VALUES (?, ?, ?, ?, ?)'
  ).run(holding_id, date, type, r2(amount), note);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.delete('/invest-events/:id', (req, res) => {
  db.prepare('DELETE FROM invest_events WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

export default router;
