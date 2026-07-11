import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, WarningConfirm } from '../ui.jsx';
import { fmt, today } from '../format.js';

/** Move money between wallets. The server validates and answers 409 with a
 *  warning if the source wallet would go negative — we then ask the user to
 *  confirm and retry with force=true. */
export default function MoveMoneyDialog({ wallets, onClose, onDone }) {
  const [from, setFrom] = useState(wallets[0]?.id ?? '');
  const [to, setTo] = useState(wallets[1]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [warning, setWarning] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const send = async (force) => {
    setError(null);
    setWarning(null);
    const amt = parseFloat(amount) || 0;
    if (!from || !to) return setError('Pick both wallets.');
    if (Number(from) === Number(to)) return setError('Choose two different wallets.');
    if (amt <= 0) return setError('Enter a positive amount.');
    setBusy(true);
    try {
      await api.post('/api/transfer', {
        from_wallet: Number(from), to_wallet: Number(to), amount: amt, date, force,
      });
      onDone();
    } catch (err) {
      setBusy(false);
      if (err.status === 409) setWarning(err.warning || err.message);
      else setError(err.message);
    }
  };

  const fromWallet = wallets.find((w) => w.id === Number(from));

  return (
    <Modal title="Move money between wallets" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); send(false); }}>
        <Field label="From wallet">
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>{w.icon} {w.name} — {fmt(w.remaining)} left</option>
            ))}
          </select>
        </Field>
        <Field label="To wallet">
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}
          </select>
        </Field>
        <div className="row">
          <Field label="Amount">
            <input type="number" step="0.01" min="0" autoFocus value={amount}
              onChange={(e) => setAmount(e.target.value)} style={{ width: 130 }} />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>

        {error && <div className="error-text">{error}</div>}
        {warning && (
          <WarningConfirm warning={warning} onConfirm={() => send(true)} onCancel={() => setWarning(null)} />
        )}
        {!warning && (
          <div className="row-end">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Move{fromWallet ? ` from ${fromWallet.name}` : ''}
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
