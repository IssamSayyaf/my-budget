import React, { useState } from 'react';
import {
  ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, Legend, PieChart, Pie, Cell,
} from 'recharts';
import { api } from '../api.js';
import { useFetch, StatTile, Empty } from '../ui.jsx';
import { fmt, fmtSigned, fmtMonth, fmtMonthShort } from '../format.js';
import {
  PALETTE, SURFACE, GRID, INK_MUTED, tooltipStyle, chartMargin,
  COLOR_VALUE, COLOR_BASIS,
} from '../theme.js';
import HoldingDialog from './HoldingDialog.jsx';
import EventDialog from './EventDialog.jsx';
import EventList from './EventList.jsx';

const axisProps = {
  tick: { fill: INK_MUTED, fontSize: 12 },
  axisLine: { stroke: GRID },
  tickLine: false,
};

export default function Investments({ version, refresh }) {
  const { data, error } = useFetch('/api/investments', [version]);
  const [dialog, setDialog] = useState(null);
  const [openEvents, setOpenEvents] = useState(null); // holding id with events expanded

  if (error) return <Empty>Could not reach the server: {error}</Empty>;
  if (!data) return <Empty>Loading…</Empty>;

  const { totals, holdings, series } = data;
  const close = () => setDialog(null);
  const done = () => { close(); refresh(); };

  const removeHolding = async (h) => {
    if (window.confirm(`Delete "${h.name}" and all its ${h.eventCount} events?`)) {
      await api.del(`/api/holdings/${h.id}`);
      refresh();
    }
  };

  const breakdown = holdings.filter((h) => h.value > 0);

  return (
    <div>
      <div className="grid-tiles">
        <StatTile label="Total invested" value={fmt(totals.invested)} />
        <StatTile label="Current value" value={fmt(totals.value)} />
        <StatTile
          label="Total gain / loss"
          value={fmtSigned(totals.gain)}
          tone={totals.gain > 0 ? 'good' : totals.gain < 0 ? 'bad' : undefined}
        />
        <StatTile
          label="Gain %"
          value={totals.gainPct != null ? `${totals.gainPct > 0 ? '+' : ''}${totals.gainPct.toFixed(2)}%` : '—'}
          tone={totals.gain > 0 ? 'good' : totals.gain < 0 ? 'bad' : undefined}
        />
      </div>

      <div className="grid-2">
        {/* Portfolio value vs invested basis over time */}
        <div className="card">
          <div className="card-title">Portfolio value vs invested</div>
          {series.length === 0 ? (
            <Empty>Log a contribution or valuation to start the growth chart.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={250}>
              <ComposedChart data={series} margin={chartMargin}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="month" tickFormatter={fmtMonthShort} {...axisProps} />
                <YAxis tickFormatter={(v) => fmt(v)} width={86} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} labelFormatter={fmtMonth} formatter={(v) => fmt(v)} />
                <Legend iconType="circle" iconSize={9} />
                <Area type="monotone" dataKey="value" name="Value" stroke={COLOR_VALUE}
                  strokeWidth={2} fill={COLOR_VALUE} fillOpacity={0.12} />
                <Line type="monotone" dataKey="invested" name="Invested" stroke={COLOR_BASIS}
                  strokeWidth={2} strokeDasharray="5 4" dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Current value by holding */}
        <div className="card">
          <div className="card-title">Current value by holding</div>
          {breakdown.length === 0 ? (
            <Empty>Nothing valued yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie data={breakdown} dataKey="value" nameKey="name"
                  innerRadius="58%" outerRadius="85%" paddingAngle={1}
                  stroke={SURFACE} strokeWidth={2}>
                  {breakdown.map((h, i) => <Cell key={h.id} fill={PALETTE[i % PALETTE.length]} />)}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmt(v)} />
                <Legend iconType="circle" iconSize={9} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head-row">
          <h3>Holdings</h3>
          <button className="btn btn-primary" onClick={() => setDialog({ kind: 'holding' })}>➕ Add holding</button>
        </div>
        {holdings.length === 0 ? (
          <Empty>No holdings yet — add your first ETF, stock or crypto position.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th><th>Kind</th>
                  <th className="num">Invested</th><th className="num">Value</th>
                  <th className="num">Gain</th><th className="num">Gain %</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => (
                  <React.Fragment key={h.id}>
                    <tr>
                      <td><b>{h.name}</b></td>
                      <td><span className="tag">{h.kind}</span></td>
                      <td className="num">{fmt(h.invested)}</td>
                      <td className="num">{fmt(h.value)}</td>
                      <td className="num" style={{ color: h.gain > 0 ? 'var(--good)' : h.gain < 0 ? 'var(--bad)' : 'inherit' }}>
                        {fmtSigned(h.gain)}
                      </td>
                      <td className="num">{h.gainPct != null ? `${h.gainPct > 0 ? '+' : ''}${h.gainPct.toFixed(2)}%` : '—'}</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" onClick={() => setDialog({ kind: 'event', holding: h })}>+ Event</button>{' '}
                        <button className="btn btn-sm" onClick={() => setOpenEvents(openEvents === h.id ? null : h.id)}>
                          {openEvents === h.id ? 'Hide' : 'Events'}
                        </button>{' '}
                        <button className="icon-btn" title="Edit" onClick={() => setDialog({ kind: 'holding', holding: h })}>✏️</button>
                        <button className="icon-btn" title="Delete" onClick={() => removeHolding(h)}>🗑</button>
                      </td>
                    </tr>
                    {openEvents === h.id && (
                      <tr>
                        <td colSpan={7} style={{ background: 'var(--page)' }}>
                          <EventList holding={h} version={version} onChanged={refresh} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dialog?.kind === 'holding' && <HoldingDialog holding={dialog.holding} onClose={close} onDone={done} />}
      {dialog?.kind === 'event' && <EventDialog holding={dialog.holding} onClose={close} onDone={done} />}
    </div>
  );
}
