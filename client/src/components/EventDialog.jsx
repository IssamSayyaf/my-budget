import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field } from '../ui.jsx';
import { today } from '../format.js';

const TYPES = [
  { value: 'contribution', label: 'Contribution — money in', hint: 'Adds to the invested basis.' },
  { value: 'withdrawal', label: 'Withdrawal — money out', hint: 'Reduces the invested basis.' },
  { value: 'valuation', label: 'Valuation — current total value', hint: 'Snapshot of what the whole position is worth today. This is how you record gains (or losses).' },
];

/** Log an investment event. Gains are entered by adding a new valuation;
 *  everything (gain, gain %, charts) re-derives from the event ledger. */
export default function EventDialog({ holding, onClose, onDone }) {
  const [type, setType] = useState('contribution');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);

  const hint = TYPES.find((t) => t.value === type)?.hint;

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt < 0 || (amt === 0 && type !== 'valuation')) {
      return setError('Enter a positive amount.');
    }
    try {
      await api.post('/api/invest-events', { holding_id: holding.id, date, type, amount: amt, note });
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={`New event · ${holding.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Type">
          <select value={type} onChange={(e) => setType(e.target.value)} autoFocus>
            {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        {hint && <div className="tile-sub" style={{ marginTop: -6, marginBottom: 12 }}>{hint}</div>}
        <div className="row">
          <Field label={type === 'valuation' ? 'Total value now' : 'Amount'}>
            <input type="number" step="0.01" min="0" value={amount}
              onChange={(e) => setAmount(e.target.value)} style={{ width: 140 }} />
          </Field>
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Log event</button>
        </div>
      </form>
    </Modal>
  );
}
