// Derived-calculation layer. Every number the UI shows is computed here,
// from the ledgers, at request time. Nothing in this file writes to the DB.
//
// The rules (from the spec, implemented literally):
//   wallet spent (month)   = -sum(negative tx in month)
//   wallet rollover        = net sum of ALL tx strictly before the month
//   wallet remaining       = rollover + funded this month - spent this month
//   total balance @ month  = net sum of all tx on/before month end
//   holding basis          = contributions - withdrawals
//   holding value          = latest valuation on/before date, else basis
import db from './db.js';

/** Round to cents. All API output goes through this so SQLite REAL sums
 *  (e.g. 0.30000000000000004) never reach the screen. */
export const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

/** 'YYYY-MM' -> { start: first day, next: first day of following month }.
 *  ISO date strings compare correctly as text, so ranges are [start, next). */
export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12
    ? `${y + 1}-01-01`
    : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { start: `${month}-01`, next };
}

export function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

/** Last `count` months ending at `endMonth`, oldest first. */
export function monthList(endMonth, count) {
  const [y, m] = endMonth.split('-').map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** Every month from `from` to `to` inclusive, capped so a typo like
 *  1926-01 can't produce a thousand-point series. */
export function monthsBetween(from, to, cap = 120) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  while (out.length < cap) {
    const cur = `${y}-${String(m).padStart(2, '0')}`;
    out.push(cur);
    if (cur >= to) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

// ---------------------------------------------------------------- wallets

/** Every wallet with its month figures, in user-defined order. */
export function walletSummaries(month) {
  const { start, next } = monthBounds(month);
  const rows = db.prepare(`
    SELECT w.id, w.name, w.icon, w.color, w.monthly_alloc, w.sort_order,
      w.target_amount, w.target_date,
      COALESCE(SUM(CASE WHEN t.date >= ? AND t.date < ? AND t.amount < 0 THEN -t.amount END), 0) AS spent,
      COALESCE(SUM(CASE WHEN t.date >= ? AND t.date < ? AND t.amount > 0 THEN  t.amount END), 0) AS funded,
      COALESCE(SUM(CASE WHEN t.date < ? THEN t.amount END), 0) AS rollover
    FROM wallets w
    LEFT JOIN transactions t ON t.wallet_id = w.id
    GROUP BY w.id
    ORDER BY w.sort_order, w.id
  `).all(start, next, start, next, start);

  return rows.map((w) => {
    const spent = r2(w.spent);
    const funded = r2(w.funded);
    const rollover = r2(w.rollover);
    const remaining = r2(rollover + funded - spent);
    return {
      ...w,
      monthly_alloc: r2(w.monthly_alloc),
      spent, funded, rollover, remaining,
      overspent: remaining < 0,
      // Savings goal progress: how much of the target the wallet holds now.
      // `remaining` IS the wallet's current balance as of this month.
      goalPct: w.target_amount > 0 ? r2(Math.min(100, Math.max(0, (remaining / w.target_amount) * 100))) : null,
    };
  });
}

/** Lifetime net balance of one wallet (used to warn before a transfer). */
export function walletBalance(walletId) {
  const row = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS bal FROM transactions WHERE wallet_id = ?'
  ).get(walletId);
  return r2(row.bal);
}

// --------------------------------------------------------------- series

/** Total balance across all wallets at the end of each listed month. */
function balanceForMonths(months) {
  const nets = db.prepare(`
    SELECT substr(date, 1, 7) AS m, SUM(amount) AS net
    FROM transactions GROUP BY m ORDER BY m
  `).all();
  return months.map((month) => {
    let bal = 0;
    for (const row of nets) if (row.m <= month) bal += row.net;
    return { month, balance: r2(bal) };
  });
}

export function balanceSeries(endMonth, count = 12) {
  return balanceForMonths(monthList(endMonth, count));
}

/** Per month: income (income ledger), spent (negative tx), net saved. */
function flowForMonths(months) {
  const incomeRows = db.prepare(`
    SELECT substr(date, 1, 7) AS m, SUM(amount) AS total
    FROM income GROUP BY m
  `).all();
  // Transfers between wallets and returns to the cash pool are mirrored
  // ledger rows, not real spending — excluded from the spending picture.
  const spentRows = db.prepare(`
    SELECT substr(date, 1, 7) AS m, SUM(-amount) AS total
    FROM transactions WHERE amount < 0 AND source NOT IN ('transfer', 'cash') GROUP BY m
  `).all();
  const income = Object.fromEntries(incomeRows.map((r) => [r.m, r.total]));
  const spent = Object.fromEntries(spentRows.map((r) => [r.m, r.total]));
  return months.map((month) => {
    const inc = r2(income[month] ?? 0);
    const sp = r2(spent[month] ?? 0);
    return { month, income: inc, spent: sp, net: r2(inc - sp) };
  });
}

export function incomeSpendingSeries(endMonth, count = 12) {
  return flowForMonths(monthList(endMonth, count));
}

/** Net worth at each month's end: pocket cash + wallet balances + portfolio
 *  value. Every part uses only rows dated on/before the month, so past
 *  months are pure snapshots like everything else. */
export function netWorthForMonths(months) {
  const balances = balanceForMonths(months);
  const events = db.prepare('SELECT * FROM invest_events ORDER BY date, id').all();
  const byHolding = new Map();
  for (const e of events) {
    if (!byHolding.has(e.holding_id)) byHolding.set(e.holding_id, []);
    byHolding.get(e.holding_id).push(e);
  }
  return months.map((month, i) => {
    let invest = 0;
    for (const evs of byHolding.values()) invest += valueAt(evs, month);
    const cash = cashPool(month);
    const wallets = balances[i].balance;
    return {
      month, cash, wallets,
      investments: r2(invest),
      netWorth: r2(cash + wallets + invest),
    };
  });
}

export function netWorthSeries(endMonth, count = 12) {
  return netWorthForMonths(monthList(endMonth, count));
}

/** Time series over a user-chosen month range (custom chart range). */
export function seriesForRange(from, to) {
  const months = monthsBetween(from, to);
  return {
    balanceSeries: balanceForMonths(months),
    monthlySeries: flowForMonths(months),
    netWorthSeries: netWorthForMonths(months),
  };
}

// ---------------------------------------------------------------- income

export function incomeBreakdown(month) {
  const { start, next } = monthBounds(month);
  const items = db.prepare(
    'SELECT * FROM income WHERE date >= ? AND date < ? ORDER BY date DESC, id DESC'
  ).all(start, next).map((i) => ({ ...i, amount: r2(i.amount) }));
  const byReason = db.prepare(`
    SELECT reason, SUM(amount) AS total FROM income
    WHERE date >= ? AND date < ?
    GROUP BY reason ORDER BY total DESC
  `).all(start, next).map((r) => ({ reason: r.reason, total: r2(r.total) }));
  const total = r2(byReason.reduce((s, r) => s + r.total, 0));
  return { month, total, byReason, items };
}

// ------------------------------------------------------------ investments

// Basis = contributions - withdrawals up to `asOf` (inclusive month end).
// Value = latest valuation on/before `asOf`, else basis at that date.
// Note: per spec, a valuation snapshot wins over later cash flows until
// the next valuation is entered.
const basisAt = (evs, asOfMonth) => evs.reduce((s, e) => {
  if (e.date.slice(0, 7) > asOfMonth) return s;
  if (e.type === 'contribution') return s + e.amount;
  if (e.type === 'withdrawal') return s - e.amount;
  return s;
}, 0);
const valueAt = (evs, asOfMonth) => {
  let latest = null;
  for (const e of evs) {
    if (e.type === 'valuation' && e.date.slice(0, 7) <= asOfMonth) latest = e;
  }
  return latest ? latest.amount : basisAt(evs, asOfMonth);
};

/** All holdings with derived basis / value / gain, plus portfolio totals
 *  and a monthly value-vs-basis series for the growth chart. */
export function investmentsOverview() {
  const holdings = db.prepare(
    'SELECT * FROM holdings ORDER BY sort_order, id'
  ).all();
  const events = db.prepare(
    'SELECT * FROM invest_events ORDER BY date, id'
  ).all();
  const byHolding = new Map(holdings.map((h) => [h.id, []]));
  for (const e of events) byHolding.get(e.holding_id)?.push(e);

  const now = currentMonth();
  const detailed = holdings.map((h) => {
    const evs = byHolding.get(h.id) ?? [];
    const basis = r2(basisAt(evs, now));
    const value = r2(valueAt(evs, now));
    const gain = r2(value - basis);
    return {
      ...h,
      invested: basis,
      value,
      gain,
      gainPct: basis > 0 ? r2((gain / basis) * 100) : null,
      eventCount: evs.length,
    };
  });

  const invested = r2(detailed.reduce((s, h) => s + h.invested, 0));
  const value = r2(detailed.reduce((s, h) => s + h.value, 0));
  const gain = r2(value - invested);

  // Growth series: from the first event's month to the current month.
  let series = [];
  if (events.length) {
    const first = events[0].date.slice(0, 7);
    const months = [];
    let [y, m] = first.split('-').map(Number);
    while (`${y}-${String(m).padStart(2, '0')}` <= now) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
    series = months.map((month) => {
      let v = 0, b = 0;
      for (const h of holdings) {
        const evs = byHolding.get(h.id) ?? [];
        v += valueAt(evs, month);
        b += basisAt(evs, month);
      }
      return { month, value: r2(v), invested: r2(b) };
    });
  }

  return {
    totals: {
      invested, value, gain,
      gainPct: invested > 0 ? r2((gain / invested) * 100) : null,
    },
    holdings: detailed,
    series,
  };
}

// ------------------------------------------------------------------- cash

/** The pocket (unallocated cash): money earned that is not in any wallet.
 *    pocket = all income
 *           − everything allocated into wallets (positive non-transfer tx)
 *           + everything returned from wallets (negative tx, source='cash').
 *  Transfers stay out on both sides — they move money between wallets only.
 *
 *  `asOfMonth` bounds it to that month's end, so viewing a PAST month shows
 *  the pocket as it was then — future entries never leak backwards (effects
 *  propagate past → future only). Omit it for the all-time value. */
export function cashPool(asOfMonth = null) {
  const bound = asOfMonth ? monthBounds(asOfMonth).next : null;
  const and = bound ? ' AND date < ?' : '';
  const p = bound ? [bound] : [];
  const income = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS s FROM income WHERE 1=1${and}`).get(...p).s;
  const funded = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE amount > 0 AND source != 'transfer'${and}`
  ).get(...p).s;
  const returned = db.prepare(
    `SELECT COALESCE(SUM(-amount), 0) AS s FROM transactions WHERE amount < 0 AND source = 'cash'${and}`
  ).get(...p).s;
  return r2(income - funded + returned);
}

// --------------------------------------------------------------- dashboard

export function dashboard(month) {
  const { start, next } = monthBounds(month);
  const inc = incomeBreakdown(month);
  // Real spending only: wallet-to-wallet transfers are excluded here (they
  // move money, they don't spend it), while the wallet view's own "spent"
  // keeps the literal ledger rule so remaining balances stay exact.
  const spendingByWallet = db.prepare(`
    SELECT w.id, w.name, w.icon, w.color, SUM(-t.amount) AS spent
    FROM wallets w
    JOIN transactions t ON t.wallet_id = w.id
    WHERE t.amount < 0 AND t.source NOT IN ('transfer', 'cash') AND t.date >= ? AND t.date < ?
    GROUP BY w.id ORDER BY w.sort_order, w.id
  `).all(start, next).map((w) => ({ ...w, spent: r2(w.spent) }));
  const spent = r2(spendingByWallet.reduce((s, w) => s + w.spent, 0));
  const invest = investmentsOverview();
  const totalBalance = balanceSeries(month, 1)[0].balance;
  // As-of the viewed month's end — a past month is a faithful snapshot,
  // untouched by anything recorded in later months.
  const cash = cashPool(month);
  return {
    month,
    income: { total: inc.total, byReason: inc.byReason },
    spent,
    netSaved: r2(inc.total - spent),
    totalBalance,
    cash,
    // Everything you own outside investments: unallocated cash + wallets.
    totalMoney: r2(cash + totalBalance),
    spendingByWallet,
    balanceSeries: balanceSeries(month, 12),
    monthlySeries: incomeSpendingSeries(month, 12),
    netWorthSeries: netWorthSeries(month, 12),
    investments: invest.totals,
  };
}
