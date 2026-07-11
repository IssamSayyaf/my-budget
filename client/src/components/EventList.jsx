import React from 'react';
import { api } from '../api.js';
import { useFetch, Empty } from '../ui.jsx';
import { fmt } from '../format.js';

const SIGNS = { contribution: '+', withdrawal: '−', valuation: '=' };
const COLORS = { contribution: 'var(--good)', withdrawal: 'var(--bad)', valuation: 'var(--ink)' };

/** Event history of one holding. Deleting an event recomputes everything. */
export default function EventList({ holding, version, onChanged }) {
  const { data: events } = useFetch(`/api/holdings/${holding.id}/events`, [holding.id, version]);

  const remove = async (ev) => {
    if (window.confirm(`Delete this ${ev.type} of ${fmt(ev.amount)}?`)) {
      await api.del(`/api/invest-events/${ev.id}`);
      onChanged();
    }
  };

  if (!events) return null;
  if (events.length === 0) return <Empty>No events for this holding yet.</Empty>;

  return (
    <div className="tx-list" style={{ borderTop: 'none' }}>
      {events.map((ev) => (
        <div className="tx-row" key={ev.id}>
          <span className="tx-date">{ev.date}</span>
          <span className="tag">{ev.type}</span>
          <span className="tx-payee">{ev.note || ''}</span>
          <span className="tx-amount" style={{ color: COLORS[ev.type] }}>
            {SIGNS[ev.type]}{fmt(ev.amount)}
          </span>
          <button className="icon-btn" title="Delete" onClick={() => remove(ev)}>🗑</button>
        </div>
      ))}
    </div>
  );
}
