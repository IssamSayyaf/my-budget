import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field } from '../ui.jsx';
import { fmt, today } from '../format.js';

const DEFAULT_REASONS = ['Salary', 'Bonus', 'Gift', 'Refund', 'Freelance', 'Sold something'];
const CUSTOM = '__custom__';

/** Log money coming in: any reason, and choose how it lands in wallets —
 *  keep it unallocated, auto-distribute by monthly allocation, or type
 *  per-wallet amounts yourself. */
export default function AddMoneyDialog({ wallets, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('Salary');
  const [customReason, setCustomReason] = useState('');
  const [distribute, setDistribute] = useState('auto');
  const [manual, setManual] = useState({}); // wallet_id -> amount string
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const amt = parseFloat(amount) || 0;
  const finalReason = reason === CUSTOM ? customReason.trim() : reason;
  const allocatable = wallets.filter((w) => w.monthly_alloc > 0);
  const manualSum = Object.values(manual).reduce((s, v) => s + (parseFloat(v) || 0), 0);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (amt <= 0) return setError('Enter a positive amount.');
    if (!finalReason) return setError('Enter a reason.');
    const allocations = Object.entries(manual)
      .map(([wallet_id, v]) => ({ wallet_id: Number(wallet_id), amount: parseFloat(v) || 0 }))
      .filter((a) => a.amount > 0);
    if (distribute === 'manual' && manualSum > amt) {
      return setError(`Allocations (${fmt(manualSum)}) exceed the amount (${fmt(amt)}).`);
    }
    setBusy(true);
    try {
      await api.post('/api/income', {
        amount: amt, date, reason: finalReason, distribute,
        allocations: distribute === 'manual' ? allocations : [],
      });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Add money" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="row">
          <Field label="Amount">
            <input type="number" step="0.01" min="0" autoFocus value={amount}
              onChange={(e) => setAmount(e.target.value)} style={{ width: 130 }} />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>

        <Field label="Source / reason">
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {DEFAULT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            <option value={CUSTOM}>Other (type your own)…</option>
          </select>
        </Field>
        {reason === CUSTOM && (
          <Field label="Custom reason">
            <input value={customReason} placeholder="e.g. Tax return"
              onChange={(e) => setCustomReason(e.target.value)} />
          </Field>
        )}

        <Field label="Where does it go?">
          <select value={distribute} onChange={(e) => setDistribute(e.target.value)}>
            <option value="auto">Auto-distribute across wallets by monthly allocation</option>
            <option value="manual">Allocate to wallets myself</option>
            <option value="none">Keep in my pocket — I'll allocate later</option>
          </select>
        </Field>

        {distribute === 'auto' && allocatable.length > 0 && amt > 0 && (
          <div className="tile" style={{ marginBottom: 12 }}>
            <div className="tile-label">Preview</div>
            {allocatable.map((w) => {
              const total = allocatable.reduce((s, x) => s + x.monthly_alloc, 0);
              return (
                <div className="reason-row" key={w.id}>
                  <span>{w.icon} {w.name}</span>
                  <b>{fmt((w.monthly_alloc / total) * amt)}</b>
                </div>
              );
            })}
          </div>
        )}

        {distribute === 'manual' && (
          <div className="tile" style={{ marginBottom: 12 }}>
            <div className="tile-label">Amount per wallet · unallocated: {fmt(Math.max(amt - manualSum, 0))}</div>
            {wallets.map((w) => (
              <div className="reason-row" key={w.id} style={{ alignItems: 'center', marginTop: 6 }}>
                <span>{w.icon} {w.name}</span>
                <input type="number" step="0.01" min="0" style={{ width: 110 }}
                  value={manual[w.id] ?? ''} placeholder="0.00"
                  onChange={(e) => setManual({ ...manual, [w.id]: e.target.value })} />
              </div>
            ))}
          </div>
        )}

        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Add {amt > 0 ? fmt(amt) : 'money'}</button>
        </div>
      </form>
    </Modal>
  );
}
