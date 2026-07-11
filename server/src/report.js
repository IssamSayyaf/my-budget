// Excel report generator: one self-contained .xlsx per month (or year) with
// KPIs, charts (drawn as SVG, rasterized locally with resvg — nothing leaves
// the machine) and the full ledger tables. Numbers come from compute.js like
// everywhere else, so a report is just a saved view of the derived model.
import ExcelJS from 'exceljs';
import { Resvg } from '@resvg/resvg-js';
import db from './db.js';
import {
  r2, currentMonth, monthBounds, walletSummaries, incomeBreakdown,
  dashboard, investmentsOverview, seriesForRange,
} from './compute.js';

// Mirror of client/src/theme.js — keep charts identical across app and report.
const C = {
  income: '#2a78d6', spending: '#eb6834', net: '#008300',
  ink: '#0b0b0b', muted: '#898781', grid: '#e1e0d9', surface: '#fcfcfb',
};

const MONEY_FMT = '#,##0.00 "€";[Red]−#,##0.00 "€"';
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (m) => MONTH_NAMES[Number(m.slice(5, 7)) - 1];
const eur = (v) => `€${Math.round(v).toLocaleString('en-US')}`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------- SVG charts

/** Round an axis max up to a pleasant 1/2/5 step. */
function niceMax(v) {
  if (v <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (v <= m * pow) return m * pow;
  return 10 * pow;
}

const FONT = `font-family="DejaVu Sans, sans-serif"`;

function chartFrame(w, h, title, yMax, m) {
  // 4 recessive gridlines + y tick labels; returns { head, plot } helpers.
  let g = `<text x="${m.l}" y="22" ${FONT} font-size="15" font-weight="bold" fill="${C.ink}">${esc(title)}</text>`;
  const plotH = h - m.t - m.b, plotW = w - m.l - m.r;
  for (let i = 0; i <= 4; i++) {
    const y = m.t + plotH - (plotH * i) / 4;
    g += `<line x1="${m.l}" y1="${y}" x2="${w - m.r}" y2="${y}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${m.l - 6}" y="${y + 4}" ${FONT} font-size="11" fill="${C.muted}" text-anchor="end">${eur((yMax * i) / 4)}</text>`;
  }
  return { g, plotH, plotW };
}

/** Grouped bars: income vs spending per month. */
function barsSVG(months, income, spending, title) {
  const w = 900, h = 340, m = { l: 64, r: 16, t: 44, b: 30 };
  const yMax = niceMax(Math.max(...income, ...spending));
  let { g, plotH, plotW } = chartFrame(w, h, title, yMax, m);
  // Legend (2 series → always present), text in ink, swatches carry identity.
  g += `<rect x="${w - 250}" y="10" width="12" height="12" rx="3" fill="${C.income}"/>
        <text x="${w - 234}" y="21" ${FONT} font-size="12" fill="${C.ink}">Income</text>
        <rect x="${w - 160}" y="10" width="12" height="12" rx="3" fill="${C.spending}"/>
        <text x="${w - 144}" y="21" ${FONT} font-size="12" fill="${C.ink}">Spending</text>`;
  const band = plotW / months.length;
  const barW = Math.min(26, (band - 10) / 2);
  months.forEach((mo, i) => {
    const cx = m.l + band * i + band / 2;
    const bars = [[income[i], C.income, cx - barW - 1], [spending[i], C.spending, cx + 1]];
    for (const [v, color, x] of bars) {
      const bh = yMax ? (plotH * v) / yMax : 0;
      if (bh > 0.5) {
        // Rounded top only: cap the radius so tiny bars stay rectangles.
        const r = Math.min(4, bh);
        g += `<path fill="${color}" d="M${x},${m.t + plotH} v${-(bh - r)} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${bh - r} z"/>`;
      }
    }
    g += `<text x="${cx}" y="${h - 10}" ${FONT} font-size="11" fill="${C.muted}" text-anchor="middle">${monthLabel(mo)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${C.surface}"/>${g}</svg>`;
}

/** Single line with soft area fill (net worth). One series → no legend box. */
function lineSVG(months, values, title, color = C.net) {
  const w = 900, h = 300, m = { l: 64, r: 70, t: 44, b: 30 };
  const yMax = niceMax(Math.max(...values));
  let { g, plotH, plotW } = chartFrame(w, h, title, yMax, m);
  const band = plotW / Math.max(1, months.length - 1);
  const pt = (i) => [m.l + band * i, m.t + plotH - (yMax ? (plotH * values[i]) / yMax : 0)];
  const pts = months.map((_, i) => pt(i));
  if (pts.length > 1) {
    const line = pts.map((p) => p.join(',')).join(' ');
    g += `<polygon points="${m.l},${m.t + plotH} ${line} ${pts[pts.length - 1][0]},${m.t + plotH}" fill="${color}" opacity="0.10"/>`;
    g += `<polyline points="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
  }
  // Direct label on the last point only (selective labeling).
  const [lx, ly] = pts[pts.length - 1];
  g += `<circle cx="${lx}" cy="${ly}" r="4.5" fill="${color}" stroke="${C.surface}" stroke-width="2"/>
        <text x="${lx + 8}" y="${ly + 4}" ${FONT} font-size="12" font-weight="bold" fill="${C.ink}">${eur(values[values.length - 1])}</text>`;
  months.forEach((mo, i) => {
    if (months.length <= 13 || i % 2 === 0) {
      g += `<text x="${pt(i)[0]}" y="${h - 10}" ${FONT} font-size="11" fill="${C.muted}" text-anchor="middle">${monthLabel(mo)}</text>`;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${C.surface}"/>${g}</svg>`;
}

/** Donut of spending by wallet, legend with values on the right. */
function donutSVG(slices, title) {
  const w = 560, h = 300, cx = 150, cy = 168, R = 92, r = 56;
  const total = slices.reduce((s, x) => s + x.value, 0);
  let g = `<text x="20" y="26" ${FONT} font-size="15" font-weight="bold" fill="${C.ink}">${esc(title)}</text>`;
  let a0 = -Math.PI / 2;
  for (const s of slices) {
    const a1 = a0 + (2 * Math.PI * s.value) / total;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a, rad) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
    // 2px surface stroke = the gap between segments.
    g += `<path d="M${p(a0, R)} A${R},${R} 0 ${large} 1 ${p(a1, R)} L${p(a1, r)} A${r},${r} 0 ${large} 0 ${p(a0, r)} z"
          fill="${s.color}" stroke="${C.surface}" stroke-width="2"/>`;
    a0 = a1;
  }
  g += `<text x="${cx}" y="${cy - 2}" ${FONT} font-size="17" font-weight="bold" fill="${C.ink}" text-anchor="middle">${eur(total)}</text>
        <text x="${cx}" y="${cy + 16}" ${FONT} font-size="11" fill="${C.muted}" text-anchor="middle">total</text>`;
  slices.forEach((s, i) => {
    const y = 56 + i * 24;
    g += `<rect x="300" y="${y - 11}" width="12" height="12" rx="3" fill="${s.color}"/>
          <text x="318" y="${y}" ${FONT} font-size="12" fill="${C.ink}">${esc(s.label)}</text>
          <text x="540" y="${y}" ${FONT} font-size="12" fill="${C.ink}" text-anchor="end">${eur(s.value)} · ${Math.round((s.value / total) * 100)}%</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${C.surface}"/>${g}</svg>`;
}

const toPng = (svg) => new Resvg(svg, { background: C.surface }).render().asPng();

// --------------------------------------------------------- workbook pieces

function addImage(wb, ws, svg, row, widthPx, heightPx) {
  const id = wb.addImage({ buffer: toPng(svg), extension: 'png' });
  ws.addImage(id, { tl: { col: 0, row }, ext: { width: widthPx, height: heightPx } });
}

function kpiSheet(ws, title, pairs) {
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { size: 16, bold: true };
  pairs.forEach(([label, value], i) => {
    const row = ws.getRow(3 + i);
    row.getCell(1).value = label;
    row.getCell(2).value = value;
    row.getCell(2).numFmt = MONEY_FMT;
    row.getCell(2).font = { bold: true };
  });
  ws.getColumn(1).width = 24;
  ws.getColumn(2).width = 16;
}

function tableSheet(ws, columns, rows) {
  ws.columns = columns.map((c) => ({ header: c.header, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const r of rows) ws.addRow(r);
  columns.forEach((c, i) => {
    if (c.money) ws.getColumn(i + 1).numFmt = MONEY_FMT;
  });
}

function transactionsRows(from, to) {
  return db.prepare(`
    SELECT t.date, w.icon || ' ' || w.name AS wallet, t.payee, t.amount, t.source, t.note
    FROM transactions t JOIN wallets w ON w.id = t.wallet_id
    WHERE t.date >= ? AND t.date < ? ORDER BY t.date, t.id
  `).all(from, to).map((t) => [t.date, t.wallet, t.payee, r2(t.amount), t.source, t.note]);
}

function addLedgerSheets(wb, from, to) {
  tableSheet(wb.addWorksheet('Transactions'), [
    { header: 'Date', width: 12 }, { header: 'Wallet', width: 20 },
    { header: 'Payee', width: 26 }, { header: 'Amount', width: 14, money: true },
    { header: 'Source', width: 10 }, { header: 'Note', width: 34 },
  ], transactionsRows(from, to));

  const incomeRows = db.prepare(
    'SELECT date, reason, amount FROM income WHERE date >= ? AND date < ? ORDER BY date, id'
  ).all(from, to).map((i) => [i.date, i.reason, r2(i.amount)]);
  tableSheet(wb.addWorksheet('Income'), [
    { header: 'Date', width: 12 }, { header: 'Reason', width: 24 },
    { header: 'Amount', width: 14, money: true },
  ], incomeRows);

  const inv = investmentsOverview();
  const events = db.prepare(`
    SELECT e.date, h.name, e.type, e.amount, e.note
    FROM invest_events e JOIN holdings h ON h.id = e.holding_id
    WHERE e.date >= ? AND e.date < ? ORDER BY e.date, e.id
  `).all(from, to).map((e) => [e.date, e.name, e.type, r2(e.amount), e.note]);
  const ws = wb.addWorksheet('Investments');
  tableSheet(ws, [
    { header: 'Holding', width: 22 }, { header: 'Kind', width: 10 },
    { header: 'Invested', width: 14, money: true }, { header: 'Value', width: 14, money: true },
    { header: 'Gain', width: 14, money: true },
  ], inv.holdings.map((h) => [h.name, h.kind, h.invested, h.value, h.gain]));
  if (events.length) {
    const start = inv.holdings.length + 3;
    ws.getCell(`A${start}`).value = 'Events in this period';
    ws.getCell(`A${start}`).font = { bold: true };
    ws.getRow(start + 1).values = ['Date', 'Holding', 'Type', 'Amount', 'Note'];
    ws.getRow(start + 1).font = { bold: true };
    events.forEach((e, i) => {
      const row = ws.getRow(start + 2 + i);
      row.values = e;
      row.getCell(4).numFmt = MONEY_FMT;
    });
  }
}

function walletsSheet(wb, month) {
  tableSheet(wb.addWorksheet('Wallets'), [
    { header: 'Wallet', width: 22 }, { header: 'Budget / month', width: 14, money: true },
    { header: 'Rollover', width: 14, money: true }, { header: 'Funded', width: 14, money: true },
    { header: 'Spent', width: 14, money: true }, { header: 'Remaining', width: 14, money: true },
    { header: 'Goal', width: 14, money: true }, { header: 'Goal %', width: 9 },
    { header: 'Goal by', width: 11 },
  ], walletSummaries(month).map((w) => [
    `${w.icon} ${w.name}`, w.monthly_alloc, w.rollover, w.funded, w.spent, w.remaining,
    w.target_amount ?? '', w.goalPct != null ? `${w.goalPct}%` : '', w.target_date ?? '',
  ]));
}

// ------------------------------------------------------------- the reports

/** One month: Overview (KPIs + charts) / Wallets / Transactions / Income /
 *  Investments. Returns an ExcelJS workbook. */
export async function buildMonthlyReport(month) {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const d = dashboard(month);
  const { start, next } = monthBounds(month);

  const ws = wb.addWorksheet('Overview');
  const nw = d.netWorthSeries[d.netWorthSeries.length - 1];
  kpiSheet(ws, `Budget report — ${monthLabel(month)} ${month.slice(0, 4)}`, [
    ['Income', d.income.total],
    ['Spending', d.spent],
    ['Net saved', d.netSaved],
    ['Pocket (cash)', d.cash],
    ['In wallets', d.totalBalance],
    ['Total money', d.totalMoney],
    ['Investments value', d.investments.value],
    ['Investments gain', d.investments.gain],
    ['Net worth', nw.netWorth],
  ]);

  const months = d.monthlySeries.map((x) => x.month);
  addImage(wb, ws, barsSVG(months, d.monthlySeries.map((x) => x.income),
    d.monthlySeries.map((x) => x.spent), 'Income vs spending — last 12 months'), 13, 900, 340);
  addImage(wb, ws, lineSVG(months, d.netWorthSeries.map((x) => x.netWorth),
    'Net worth — cash + wallets + investments'), 31, 900, 300);
  if (d.spendingByWallet.length) {
    // Names only in the chart: resvg has no colour-emoji font, so wallet
    // icons would rasterize as tofu (they stay in the worksheet cells).
    addImage(wb, ws, donutSVG(
      d.spendingByWallet.map((w) => ({ label: w.name, value: w.spent, color: w.color })),
      `Spending by wallet — ${monthLabel(month)}`), 47, 560, 300);
  }

  walletsSheet(wb, month);
  addLedgerSheets(wb, start, next);
  return wb;
}

/** One year: Overview (yearly KPIs + charts) / Months / Wallets (December
 *  view = year-end state) / Transactions / Income / Investments. */
export async function buildYearlyReport(year) {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const from = `${year}-01`, to = `${year}-12`;
  const { monthlySeries, netWorthSeries } = seriesForRange(from, to);
  const income = r2(monthlySeries.reduce((s, x) => s + x.income, 0));
  const spent = r2(monthlySeries.reduce((s, x) => s + x.spent, 0));
  const nw = netWorthSeries[netWorthSeries.length - 1];

  const ws = wb.addWorksheet('Overview');
  kpiSheet(ws, `Yearly report — ${year}`, [
    ['Income', income],
    ['Spending', spent],
    ['Net saved', r2(income - spent)],
    ['Net worth (end of year)', nw.netWorth],
    ['  of which cash', nw.cash],
    ['  of which wallets', nw.wallets],
    ['  of which investments', nw.investments],
  ]);

  const months = monthlySeries.map((x) => x.month);
  addImage(wb, ws, barsSVG(months, monthlySeries.map((x) => x.income),
    monthlySeries.map((x) => x.spent), `Income vs spending — ${year}`), 11, 900, 340);
  addImage(wb, ws, lineSVG(months, netWorthSeries.map((x) => x.netWorth),
    `Net worth over ${year}`), 29, 900, 300);
  const byWallet = db.prepare(`
    SELECT w.name AS label, w.color, SUM(-t.amount) AS value
    FROM transactions t JOIN wallets w ON w.id = t.wallet_id
    WHERE t.amount < 0 AND t.source NOT IN ('transfer', 'cash')
      AND t.date >= ? AND t.date < ?
    GROUP BY w.id ORDER BY w.sort_order, w.id
  `).all(`${year}-01-01`, `${year + 1}-01-01`).map((x) => ({ ...x, value: r2(x.value) }));
  if (byWallet.length) {
    addImage(wb, ws, donutSVG(byWallet, `Spending by wallet — ${year}`), 45, 560, 300);
  }

  tableSheet(wb.addWorksheet('Months'), [
    { header: 'Month', width: 10 },
    { header: 'Income', width: 14, money: true }, { header: 'Spending', width: 14, money: true },
    { header: 'Net saved', width: 14, money: true }, { header: 'Cash', width: 14, money: true },
    { header: 'Wallets', width: 14, money: true }, { header: 'Investments', width: 14, money: true },
    { header: 'Net worth', width: 14, money: true },
  ], monthlySeries.map((x, i) => [
    x.month, x.income, x.spent, x.net,
    netWorthSeries[i].cash, netWorthSeries[i].wallets,
    netWorthSeries[i].investments, netWorthSeries[i].netWorth,
  ]));

  walletsSheet(wb, `${year}-12`);
  addLedgerSheets(wb, `${year}-01-01`, `${year + 1}-01-01`);
  return wb;
}

/** Buffer + filename, for Telegram uploads and saved copies. */
export async function monthlyReportFile(month) {
  const wb = await buildMonthlyReport(month);
  return { filename: `budget-${month}.xlsx`, buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}

export async function yearlyReportFile(year) {
  const wb = await buildYearlyReport(year);
  return { filename: `budget-${year}-full-year.xlsx`, buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}
