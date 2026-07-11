import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, WarningConfirm } from '../ui.jsx';
import { fmt, today } from '../format.js';

/** Return money from a wallet back to unallocated cash. The wallet balance
 *  drops, the cash pool rises — and it never counts as spending. */
export default function ReturnDialog({ wallet, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [warning, setWarning] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const send = async (force) => {
    setError(null);
    setWarning(null);
    const amt = parseFloat(amount) || 0;
    if (amt <= 0) return setError('Enter a positive amount.');
    setBusy(true);
    try {
      await api.post('/api/return', { wallet_id: wallet.id, amount: amt, date, note, force });
      onDone();
    } catch (err) {
      setBusy(false);
      if (err.status === 409) setWarning(err.warning || err.message);
      else setError(err.message);
    }
  };

  return (
    <Modal title={`Return to pocket · ${wallet.icon} ${wallet.name}`} onClose={onClose}>
      <p className="tile-sub" style={{ marginTop: 0 }}>
        Takes money out of this wallet ({fmt(wallet.remaining)} left) and puts
        it back into your pocket (unallocated cash).
      </p>
      <form onSubmit={(e) => { e.preventDefault(); send(false); }}>
        <div className="row">
          <Field label="Amount">
            <input type="number" step="0.01" min="0" autoFocus value={amount}
              onChange={(e) => setAmount(e.target.value)} style={{ width: 130 }} />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input value={note} placeholder="e.g. over-allocated this month"
            onChange={(e) => setNote(e.target.value)} />
        </Field>

        {error && <div className="error-text">{error}</div>}
        {warning && (
          <WarningConfirm warning={warning} onConfirm={() => send(true)} onCancel={() => setWarning(null)} />
        )}
        {!warning && (
          <div className="row-end">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>↩ Return to pocket</button>
          </div>
        )}
      </form>
    </Modal>
  );
}
