import React, { useState } from 'react';
import {
  ResponsiveContainer, PieChart, Pie, Cell, ComposedChart, Bar, Line, Area,
  LineChart, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine,
} from 'recharts';
import { useFetch, StatTile, Empty } from '../ui.jsx';
import { fmt, fmtSigned, fmtMonth, fmtMonthShort } from '../format.js';
import {
  SURFACE, GRID, INK, INK_MUTED, tooltipStyle, chartMargin,
  COLOR_INCOME, COLOR_SPENDING, COLOR_NET, COLOR_VALUE, PALETTE,
} from '../theme.js';

// Net-worth composition colors, from the validated palette (fixed order).
const COLOR_NW_WALLETS = PALETTE[0]; // blue — matches the balance chart
const COLOR_NW_CASH = PALETTE[2];    // yellow — the pocket
const COLOR_NW_INVEST = PALETTE[4];  // violet — investments

const axisProps = {
  tick: { fill: INK_MUTED, fontSize: 12 },
  axisLine: { stroke: GRID },
  tickLine: false,
};

export default function Dashboard({ month, version, goToInvestments }) {
  const { data, error } = useFetch(`/api/dashboard?month=${month}`, [month, version]);
  // Time-chart range: last 6/12 months, or a custom from→to the user types.
  const [range, setRange] = useState(12); // 6 | 12 | 'custom'
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const customOk = range === 'custom' && /^\d{4}-\d{2}$/.test(from)
    && /^\d{4}-\d{2}$/.test(to) && from <= to;
  const { data: custom } = useFetch(
    customOk ? `/api/series?from=${from}&to=${to}` : null,
    [customOk, from, to, version]
  );

  if (error) return <Empty>Could not reach the server: {error}</Empty>;
  if (!data) return <Empty>Loading…</Empty>;

  const inv = data.investments;
  const balanceData = customOk && custom ? custom.balanceSeries : data.balanceSeries.slice(-(range === 'custom' ? 12 : range));
  const monthlyData = customOk && custom ? custom.monthlySeries : data.monthlySeries;
  const netWorthData = customOk && custom ? custom.netWorthSeries : data.netWorthSeries.slice(-(range === 'custom' ? 12 : range));
  const hasAnyData = data.balanceSeries.some((p) => p.balance !== 0)
    || data.monthlySeries.some((p) => p.income !== 0 || p.spent !== 0);

  return (
    <div>
      <div className="grid-tiles">
        <StatTile label={`Income · ${fmtMonth(month)}`} value={fmt(data.income.total)} />
        <StatTile label={`Spent · ${fmtMonth(month)}`} value={fmt(data.spent)} />
        <StatTile
          label="Net saved"
          value={fmtSigned(data.netSaved)}
          tone={data.netSaved > 0 ? 'good' : data.netSaved < 0 ? 'bad' : undefined}
        />
        <StatTile label="👛 Pocket" value={fmt(data.cash)} sub="cash not in any wallet" />
        <StatTile label="In wallets" value={fmt(data.totalBalance)} />
        <StatTile label="Total money" value={fmt(data.totalMoney)} sub="pocket + wallets" />
      </div>

      <div className="grid-2">
        {/* Spending by wallet (donut) */}
        <div className="card">
          <div className="card-title">Spending by wallet · {fmtMonth(month)}</div>
          {data.spendingByWallet.length === 0 ? (
            <Empty>No spending recorded this month yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={data.spendingByWallet}
                  dataKey="spent"
                  nameKey="name"
                  innerRadius="58%"
                  outerRadius="85%"
                  paddingAngle={1}
                  stroke={SURFACE}
                  strokeWidth={2}
                >
                  {data.spendingByWallet.map((w) => <Cell key={w.id} fill={w.color} />)}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmt(v)} />
                <Legend iconType="circle" iconSize={9} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Income by reason */}
        <div className="card">
          <div className="card-title">Income by reason · {fmtMonth(month)}</div>
          {data.income.byReason.length === 0 ? (
            <Empty>No income recorded this month yet.</Empty>
          ) : (
            <div className="reason-list">
              {data.income.byReason.map((r) => (
                <div className="reason-row" key={r.reason}>
                  <span>{r.reason}</span>
                  <b>{fmt(r.total)}</b>
                </div>
              ))}
              <div className="reason-row" style={{ borderTop: `1px solid ${GRID}`, paddingTop: 6 }}>
                <span><b>Total</b></span>
                <b>{fmt(data.income.total)}</b>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Total balance over time */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head-row">
          <div className="card-title" style={{ marginBottom: 0 }}>Total balance over time</div>
          <div className="range-picker" style={{ alignItems: 'center' }}>
            {[6, 12].map((n) => (
              <button
                key={n}
                className={`range-btn${range === n ? ' active' : ''}`}
                onClick={() => setRange(n)}
              >
                {n}m
              </button>
            ))}
            <button
              className={`range-btn${range === 'custom' ? ' active' : ''}`}
              onClick={() => setRange('custom')}
            >
              Custom
            </button>
            {range === 'custom' && (
              <>
                <input type="month" value={from} onChange={(e) => setFrom(e.target.value)}
                  className="month-picker" style={{ padding: '3px 6px', fontSize: 12 }} aria-label="From month" />
                <span style={{ color: 'var(--muted)' }}>→</span>
                <input type="month" value={to} onChange={(e) => setTo(e.target.value)}
                  className="month-picker" style={{ padding: '3px 6px', fontSize: 12 }} aria-label="To month" />
              </>
            )}
          </div>
        </div>
        {range === 'custom' && !customOk && (
          <div className="tile-sub" style={{ marginBottom: 6 }}>
            Pick a start and end month (start ≤ end) — both time charts will follow it.
          </div>
        )}
        {!hasAnyData ? (
          <Empty>Your balance curve will appear once you record income or spending.</Empty>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={balanceData} margin={chartMargin}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="month" tickFormatter={fmtMonthShort} {...axisProps} />
              <YAxis tickFormatter={(v) => fmt(v)} width={86} {...axisProps} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={fmtMonth}
                formatter={(v) => [fmt(v), 'Balance']}
              />
              <Line
                type="monotone"
                dataKey="balance"
                stroke={COLOR_VALUE}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Net worth: what everything adds up to, and what it is made of */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head-row">
          <div className="card-title" style={{ marginBottom: 0 }}>
            Net worth · pocket + wallets + investments
          </div>
          <div className="range-picker">
            <a className="btn" href={`/api/report/monthly/${month}`}>⬇ Excel · {fmtMonth(month)}</a>
            <a className="btn" href={`/api/report/yearly/${month.slice(0, 4)}`}>⬇ Excel · {month.slice(0, 4)}</a>
          </div>
        </div>
        {!hasAnyData ? (
          <Empty>Your net worth curve will appear once you record income or spending.</Empty>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={netWorthData} margin={chartMargin}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="month" tickFormatter={fmtMonthShort} {...axisProps} />
              <YAxis tickFormatter={(v) => fmt(v)} width={86} {...axisProps} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={fmtMonth} formatter={(v) => fmt(v)} />
              <Legend iconType="circle" iconSize={9} />
              <Area type="monotone" dataKey="wallets" name="Wallets" stackId="nw"
                stroke={COLOR_NW_WALLETS} fill={COLOR_NW_WALLETS} fillOpacity={0.5} strokeWidth={1} />
              <Area type="monotone" dataKey="cash" name="Pocket" stackId="nw"
                stroke={COLOR_NW_CASH} fill={COLOR_NW_CASH} fillOpacity={0.5} strokeWidth={1} />
              <Area type="monotone" dataKey="investments" name="Investments" stackId="nw"
                stroke={COLOR_NW_INVEST} fill={COLOR_NW_INVEST} fillOpacity={0.5} strokeWidth={1} />
              <Line type="monotone" dataKey="netWorth" name="Net worth" stroke={INK}
                strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid-2">
        {/* Income vs spending with net line */}
        <div className="card">
          <div className="card-title">
            Income vs spending · {customOk ? `${from} → ${to}` : 'last 12 months'}
          </div>
          {!hasAnyData ? (
            <Empty>Nothing recorded yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={monthlyData} margin={chartMargin} barGap={2}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="month" tickFormatter={fmtMonthShort} {...axisProps} />
                <YAxis tickFormatter={(v) => fmt(v)} width={86} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} labelFormatter={fmtMonth} formatter={(v) => fmt(v)} />
                <Legend iconType="circle" iconSize={9} />
                <ReferenceLine y={0} stroke={GRID} />
                <Bar dataKey="income" name="Income" fill={COLOR_INCOME} radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar dataKey="spent" name="Spending" fill={COLOR_SPENDING} radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Line type="monotone" dataKey="net" name="Net saved" stroke={COLOR_NET} strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Investments summary card */}
        <div className="card">
          <div className="card-head-row">
            <div className="card-title" style={{ marginBottom: 0 }}>Investments</div>
            <button className="link-btn" onClick={goToInvestments}>Open →</button>
          </div>
          <div className="grid-tiles" style={{ marginBottom: 0 }}>
            <StatTile label="Invested" value={fmt(inv.invested)} />
            <StatTile label="Current value" value={fmt(inv.value)} />
            <StatTile
              label="Gain / loss"
              value={fmtSigned(inv.gain)}
              sub={inv.gainPct != null ? `${inv.gainPct > 0 ? '+' : ''}${inv.gainPct.toFixed(2)}%` : '—'}
              tone={inv.gain > 0 ? 'good' : inv.gain < 0 ? 'bad' : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
