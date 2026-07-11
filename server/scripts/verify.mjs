// End-to-end verification of the derived-calculation rules, run against a
// THROWAWAY database (your real budget.db is never touched).
//
//   cd server && npm run verify
//
// It boots the real server on a test port, drives the real HTTP API, and
// asserts every checkpoint from the spec with hand-computed numbers.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4599;
const BASE = `http://127.0.0.1:${PORT}/api`;
const TEST_DB = path.join(os.tmpdir(), `budget-verify-${process.pid}.db`);

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ✔ ${name}`); }
  else { failed++; console.log(`  ✘ ${name}\n      expected ${e}\n      got      ${a}`); }
}

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}
const get = (u) => call('GET', u);
const post = (u, b) => call('POST', u, b);
const put = (u, b) => call('PUT', u, b);
const del = (u) => call('DELETE', u);

// ---- boot the real server on a scratch DB -------------------------------
const server = spawn('node', ['src/index.js'], {
  cwd: path.join(import.meta.dirname, '..'),
  env: { ...process.env, PORT, BUDGET_DB_PATH: TEST_DB },
  stdio: 'ignore',
});
for (let i = 0; ; i++) {
  try { await fetch(`${BASE}/wallets`); break; }
  catch { if (i > 50) throw new Error('server did not start'); await new Promise((r) => setTimeout(r, 100)); }
}

try {
  // Two wallets. A allocates 100/month, B 50/month (auto-split is 2:1).
  const A = (await post('/wallets', { name: 'A', monthly_alloc: 100 })).data.id;
  const B = (await post('/wallets', { name: 'B', monthly_alloc: 50 })).data.id;

  // June history: fund A +300, spend A -120.
  await post('/transactions', { wallet_id: A, date: '2026-06-02', amount: 300, payee: 'fund' });
  await post('/transactions', { wallet_id: A, date: '2026-06-15', amount: -120, payee: 'spend' });

  console.log('\nCheckpoint 1 — June, computed by hand:');
  let a = (await get('/wallets?month=2026-06')).data.find((w) => w.id === A);
  check('A rollover=0 funded=300 spent=120 remaining=180',
    [a.rollover, a.funded, a.spent, a.remaining], [0, 300, 120, 180]);

  // July activity: fund +100, spend -30 and -20.
  await post('/transactions', { wallet_id: A, date: '2026-07-01', amount: 100, payee: 'fund' });
  await post('/transactions', { wallet_id: A, date: '2026-07-03', amount: -30, payee: 'spend' });
  await post('/transactions', { wallet_id: A, date: '2026-07-04', amount: -20, payee: 'spend' });

  console.log('\nCheckpoint 2 — July, computed by hand (rollover carries June):');
  a = (await get('/wallets?month=2026-07')).data.find((w) => w.id === A);
  check('A rollover=180 funded=100 spent=50 remaining=230',
    [a.rollover, a.funded, a.spent, a.remaining], [180, 100, 50, 230]);

  console.log('\nRunning balance — every history row shows the cash left after it:');
  const runA = (await get(`/wallets/${A}/transactions`)).data;
  check('newest row (−20) leaves 230; oldest row (+300) left 300',
    [runA[0].balance_after, runA[runA.length - 1].balance_after], [230, 300]);

  console.log('\nCustom chart range — /api/series over a chosen from→to:');
  const ser = (await get('/series?from=2026-06&to=2026-07')).data;
  check('two months, hand-computed balances (June 180, July 230)',
    ser.balanceSeries.map((p) => [p.month, p.balance]), [['2026-06', 180], ['2026-07', 230]]);
  check('income/spending series covers the same range',
    ser.monthlySeries.map((p) => p.month), ['2026-06', '2026-07']);
  check('reversed range is rejected', (await get('/series?from=2026-07&to=2026-06')).status, 400);

  console.log('\nTransfer — updates both wallets and records a transfer row:');
  const tr = await post('/transfer', { from_wallet: A, to_wallet: B, amount: 60, date: '2026-07-05' });
  check('transfer accepted', tr.status, 201);
  let ws = (await get('/wallets?month=2026-07')).data;
  a = ws.find((w) => w.id === A);
  const b = ws.find((w) => w.id === B);
  check('A remaining dropped by 60 (230→170)', a.remaining, 170);
  check('B remaining rose by 60 (0→60)', b.remaining, 60);
  const bTxs = (await get(`/wallets/${B}/transactions`)).data;
  check('mirrored ledger row exists in B (source=transfer, +60)',
    [bTxs[0]?.source, bTxs[0]?.amount], ['transfer', 60]);
  const over = await post('/transfer', { from_wallet: B, to_wallet: A, amount: 500, date: '2026-07-05' });
  check('overdraw warns with 409 until forced', [over.status, Boolean(over.data.warning)], [409, true]);

  console.log('\nIncome — non-salary reason appears in the breakdown:');
  await post('/income', { amount: 250, date: '2026-07-06', reason: 'Freelance', distribute: 'none' });
  await post('/income', { amount: 150, date: '2026-07-07', reason: 'Salary', distribute: 'auto' });
  const inc = (await get('/income?month=2026-07')).data;
  check('Freelance 250 in by-reason breakdown',
    inc.byReason.find((r) => r.reason === 'Freelance')?.total, 250);
  check('income total = 400', inc.total, 400);
  ws = (await get('/wallets?month=2026-07')).data;
  check('salary auto-split 2:1 → A +100, B +50 funded',
    [ws.find((w) => w.id === A).funded, ws.find((w) => w.id === B).funded], [200, 110]);

  console.log('\nCash pool — unallocated money, and returning from a wallet:');
  // income 400 − allocated into wallets (300+100 manual, 100+50 salary) = −150.
  check('cash = income − allocations (400 − 550 = −150)',
    (await get('/cash')).data.cash, -150);
  await post('/return', { wallet_id: A, amount: 40, date: '2026-07-08', note: 'back to cash' });
  a = (await get('/wallets?month=2026-07')).data.find((w) => w.id === A);
  check('A remaining dropped by 40 (270→230)', a.remaining, 230);
  check('cash rose by 40 (−150→−110)', (await get('/cash')).data.cash, -110);
  const dashAfterReturn = (await get('/dashboard?month=2026-07')).data;
  check('return is not spending: dashboard spent still 50', dashAfterReturn.spent, 50);
  check('total money unchanged by return (cash −110 + wallets 340 = 230)',
    dashAfterReturn.totalMoney, 230);
  const overReturn = await post('/return', { wallet_id: B, amount: 999, date: '2026-07-08' });
  check('over-returning warns with 409 until forced',
    [overReturn.status, Boolean(overReturn.data.warning)], [409, true]);

  console.log('\nCash is editable — adjustments and income edits move the pool:');
  await post('/income', { amount: -50, date: '2026-07-09', reason: 'Adjustment', distribute: 'none' });
  check('negative adjustment lowers cash by 50 (−110→−160)', (await get('/cash')).data.cash, -160);
  let inc2 = (await get('/income?month=2026-07')).data;
  check('adjustment visible in breakdown (−50) and total (350)',
    [inc2.byReason.find((r) => r.reason === 'Adjustment')?.total, inc2.total], [-50, 350]);
  const freelance = inc2.items.find((i) => i.reason === 'Freelance');
  await put(`/income/${freelance.id}`, { amount: 300 }); // was 250
  inc2 = (await get('/income?month=2026-07')).data;
  check('editing an income entry updates total (350→400) and cash (−160→−110)',
    [inc2.total, (await get('/cash')).data.cash], [400, -110]);

  console.log('\nMonth carryover — rollover is automatic, fund_month fills the new month:');
  // Funding 50 exceeds the cash pool (currently −110) → warned until forced.
  const overFund = await post('/months/start', { month: '2026-08', allocations: [{ wallet_id: A, amount: 50 }] });
  check('funding beyond cash warns with 409 until forced', overFund.status, 409);
  await post('/months/start', { month: '2026-08', allocations: [{ wallet_id: A, amount: 50 }], force: true });
  // August: A carries its whole July-end balance (230) as rollover + new 50.
  a = (await get('/wallets?month=2026-08')).data.find((w) => w.id === A);
  check('August rollover carries July balance automatically (230)', a.rollover, 230);
  check('August funded 50 → remaining 280', [a.funded, a.remaining], [50, 280]);
  check('funding came out of cash (−110 → −160)', (await get('/cash')).data.cash, -160);
  // Past isolation: viewing July must be a pure snapshot — the August
  // funding above must NOT leak backwards into July's pocket or wallets.
  check('viewing July: pocket unaffected by August entries (−110)',
    (await get('/cash?month=2026-07')).data.cash, -110);
  const julyA = (await get('/wallets?month=2026-07')).data.find((w) => w.id === A);
  check('viewing July: wallet remaining unaffected by August funding (230)', julyA.remaining, 230);
  const julyDash = (await get('/dashboard?month=2026-07')).data;
  check('viewing July: dashboard pocket + total money are July-end snapshots',
    [julyDash.cash, julyDash.totalMoney], [-110, 230]);

  console.log('\nInvestments — valuation drives gain, gain % and the growth series:');
  const H = (await post('/holdings', { name: 'ETF', kind: 'ETF' })).data.id;
  await post('/invest-events', { holding_id: H, date: '2026-06-10', type: 'contribution', amount: 500 });
  let inv = (await get('/investments')).data;
  check('before valuation: value falls back to basis (500), gain 0',
    [inv.totals.invested, inv.totals.value, inv.totals.gain], [500, 500, 0]);
  await post('/invest-events', { holding_id: H, date: '2026-07-01', type: 'valuation', amount: 620 });
  inv = (await get('/investments')).data;
  check('after valuation 620: gain 120, gain % 24',
    [inv.totals.gain, inv.totals.gainPct], [120, 24]);
  check('growth series: June=basis 500, July=valuation 620',
    inv.series.map((p) => p.value), [500, 620]);
  await post('/invest-events', { holding_id: H, date: '2026-07-08', type: 'withdrawal', amount: 100 });
  inv = (await get('/investments')).data;
  check('withdrawal reduces basis to 400; value stays at last valuation 620',
    [inv.totals.invested, inv.totals.value, inv.totals.gain], [400, 620, 220]);

  console.log('\nDerived, not snapshotted — editing history moves the balance curve:');
  const juneBalanceBefore = (await get('/dashboard?month=2026-07')).data.balanceSeries
    .find((p) => p.month === '2026-06').balance;
  const aTxs = (await get(`/wallets/${A}/transactions`)).data;
  const juneSpend = aTxs.find((t) => t.date === '2026-06-15');
  await put(`/transactions/${juneSpend.id}`, { amount: -150 }); // was -120
  const afterEdit = (await get('/dashboard?month=2026-07')).data.balanceSeries
    .find((p) => p.month === '2026-06').balance;
  // June balance = +300 fund − 120 spend = 180; the edit makes it 150,
  // deleting the spend entirely makes it 300.
  check('June balance moved by the -30 edit', [juneBalanceBefore, afterEdit], [180, 150]);
  await del(`/transactions/${juneSpend.id}`);
  const afterDelete = (await get('/dashboard?month=2026-07')).data.balanceSeries
    .find((p) => p.month === '2026-06').balance;
  check('deleting the old transaction moves it again', afterDelete, 300);

  console.log('\nReceipts — attach, fetch back identical bytes, replace:');
  // June-dated so it doesn't disturb the July rounding checkpoint below.
  const rTx = (await post('/transactions', { wallet_id: B, date: '2026-06-25', amount: -5, payee: 'Receipt test' })).data.id;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
  const rec = await post(`/transactions/${rTx}/receipt`, { filename: 'r.png', mime: 'image/png', data: png });
  check('receipt accepted', rec.status, 201);
  const fetched = await fetch(`${BASE}/receipts/${rec.data.id}`);
  const bytes = Buffer.from(await fetched.arrayBuffer()).toString('base64');
  check('served back with same bytes and mime',
    [fetched.headers.get('content-type'), bytes], ['image/png', png]);
  const withReceipt = (await get(`/wallets/${B}/transactions`)).data.find((t) => t.id === rTx);
  check('transaction row carries receipt_id', withReceipt.receipt_id, rec.data.id);
  const rec2 = await post(`/transactions/${rTx}/receipt`, { filename: 'r2.png', mime: 'image/png', data: png });
  check('re-upload replaces (same receipt id)', rec2.data.id, rec.data.id);

  console.log('\nRounding — float artifacts never reach the API:');
  await post('/transactions', { wallet_id: B, date: '2026-07-09', amount: -0.1 });
  await post('/transactions', { wallet_id: B, date: '2026-07-09', amount: -0.2 });
  const b2 = (await get('/wallets?month=2026-07')).data.find((w) => w.id === B);
  check('0.1 + 0.2 spent shows as exactly 0.3', b2.spent, 0.3);

  console.log('\nMonth reset — back to the month\'s opening state, with a backup first:');
  const sum = (await get('/months/2026-08/summary')).data;
  check('summary previews what a reset would delete (the 1 August funding tx)',
    [sum.transactions, sum.income, sum.transfers], [1, 0, 0]);
  const resetOut = (await post('/months/2026-08/reset', {})).data;
  check('reset reports deletions and a backup filename',
    [resetOut.deleted.transactions, resetOut.backup.startsWith('budget-before-reset-2026-08')], [1, true]);
  const backupPath = path.join(path.dirname(TEST_DB), 'backups', resetOut.backup);
  check('backup file was written before deleting', fs.existsSync(backupPath), true);
  fs.rmSync(backupPath, { force: true });
  const aAug = (await get('/wallets?month=2026-08')).data.find((w) => w.id === A);
  check('August back to its opening state: funded 0, remaining = rollover',
    [aAug.funded, aAug.remaining === aAug.rollover], [0, true]);
  check('the funding money returned to the pocket (−160 → −110)',
    (await get('/cash')).data.cash, -110);

  console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : 'FAILURES'}: ${passed} passed, ${failed} failed`);
} finally {
  server.kill();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + suffix, { force: true });
}
process.exit(failed === 0 ? 0 : 1);
