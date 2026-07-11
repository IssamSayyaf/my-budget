import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, useFetch, Empty } from '../ui.jsx';
import { fmt, fmtSigned, fmtMonth, today } from '../format.js';

/** Manage the cash pool directly.
 *  Cash is derived (income − allocations + returns), so "modifying cash"
 *  means editing its sources: adjust it up/down with a ± entry, or
 *  edit/delete the month's income entries. Wallet money is untouched. */
export default function CashDialog({ month, cash, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('Adjustment');
  const [editing, setEditing] = useState(null); // income row being edited
  const [error, setError] = useState(null);
  // Local bump so the entries list refreshes without closing the dialog.
  const [localVersion, setLocalVersion] = useState(0);
  const { data: income } = useFetch(`/api/income?month=${month}`, [month, localVersion]);

  const changed = () => { setLocalVersion((v) => v + 1); onDone(); };

  const startEdit = (entry) => {
    setEditing(entry);
    setAmount(String(entry.amount));
    setDate(entry.date);
    setReason(entry.reason);
    setError(null);
  };

  const reset = () => {
    setEditing(null);
    setAmount('');
    setReason('Adjustment');
    setDate(today());
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt === 0) return setError('Enter a non-zero amount (negative lowers cash).');
    if (!reason.trim()) return setError('Enter a reason.');
    try {
      if (editing) {
        await api.put(`/api/income/${editing.id}`, { amount: amt, date, reason: reason.trim() });
      } else {
        await api.post('/api/income', { amount: amt, date, reason: reason.trim(), distribute: 'none' });
      }
      reset();
      changed();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (entry) => {
    if (window.confirm(`Delete "${entry.reason}" of ${fmt(entry.amount)}? This changes your cash.`)) {
      await api.del(`/api/income/${entry.id}`);
      if (editing?.id === entry.id) reset();
      changed();
    }
  };

  return (
    <Modal title="👛 Pocket" onClose={onClose} wide>
      <div className="tile" style={{ marginBottom: 14 }}>
        <div className="tile-label">In your pocket (cash not in any wallet)</div>
        <div className="tile-value">{fmt(cash)}</div>
        <div className="tile-sub">
          Derived from income − wallet allocations + returns. Adjust it below,
          or edit the entries; money already inside wallets is not touched.
        </div>
      </div>

      <form onSubmit={submit}>
        <div className="row">
          <Field label={editing ? `Editing: ${editing.reason}` : 'Amount (use − to lower cash)'}>
            <input type="number" step="0.01" autoFocus value={amount}
              placeholder="e.g. -12.50" onChange={(e) => setAmount(e.target.value)} style={{ width: 140 }} />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Reason">
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          {editing && <button type="button" className="btn" onClick={reset}>Cancel edit</button>}
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button type="submit" className="btn btn-primary">
            {editing ? 'Save entry' : 'Adjust pocket'}
          </button>
        </div>
      </form>

      <div className="card-title" style={{ marginTop: 18 }}>
        Income & adjustments · {fmtMonth(month)}
      </div>
      {!income || income.items.length === 0 ? (
        <Empty>No entries this month.</Empty>
      ) : (
        <div className="tx-list">
          {income.items.map((entry) => (
            <div className="tx-row" key={entry.id}>
              <span className="tx-date">{entry.date}</span>
              <span className="tx-payee">{entry.reason}</span>
              <span className="tx-amount" style={{ color: entry.amount < 0 ? 'var(--bad)' : 'var(--good)' }}>
                {fmtSigned(entry.amount)}
              </span>
              <button className="icon-btn" title="Edit" onClick={() => startEdit(entry)}>✏️</button>
              <button className="icon-btn" title="Delete" onClick={() => remove(entry)}>🗑</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
