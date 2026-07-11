import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field } from '../ui.jsx';
import { today } from '../format.js';
import { compressImage } from '../image.js';

/** One dialog for three cases:
 *   mode='spend'  → new negative transaction (user types a positive number)
 *   mode='fund'   → new positive transaction
 *   mode='edit'   → edit an existing transaction (sign preserved)          */
export default function TxDialog({ wallet, mode, tx, onClose, onDone }) {
  const editing = mode === 'edit';
  const sign = editing ? (tx.amount < 0 ? -1 : 1) : (mode === 'spend' ? -1 : 1);
  const [amount, setAmount] = useState(editing ? String(Math.abs(tx.amount)) : '');
  const [date, setDate] = useState(editing ? tx.date : today());
  const [payee, setPayee] = useState(editing ? tx.payee : '');
  const [note, setNote] = useState(editing ? tx.note : '');
  const [receipt, setReceipt] = useState(null); // compressed image to attach
  const [error, setError] = useState(null);

  const titles = {
    spend: `Spend from ${wallet.icon} ${wallet.name}`,
    fund: `Add funds to ${wallet.icon} ${wallet.name}`,
    edit: `Edit transaction · ${wallet.name}`,
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const amt = parseFloat(amount) || 0;
    if (amt <= 0) return setError('Enter a positive amount.');
    try {
      let txId = tx?.id;
      if (editing) {
        await api.put(`/api/transactions/${tx.id}`, { date, payee, note, amount: sign * amt });
      } else {
        const created = await api.post('/api/transactions', {
          wallet_id: wallet.id, date, payee, note, amount: sign * amt,
          source: receipt ? 'receipt' : 'manual',
        });
        txId = created.id;
      }
      if (receipt && txId) await api.post(`/api/transactions/${txId}/receipt`, receipt);
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={titles[mode]} onClose={onClose}>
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
        <Field label={sign < 0 ? 'Paid to' : 'From'}>
          <input value={payee} placeholder={sign < 0 ? 'e.g. Lidl, Landlord' : 'e.g. Cash deposit'}
            onChange={(e) => setPayee(e.target.value)} />
        </Field>
        <Field label="Note (optional)">
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="Receipt photo (optional)">
          <div className="row">
            <input type="file" accept="image/*"
              onChange={async (e) => {
                const f = e.target.files[0];
                if (!f) return setReceipt(null);
                try { setReceipt(await compressImage(f)); setError(null); }
                catch (err) { setError(err.message); }
              }} />
            {receipt && <span className="tag">📎 {receipt.filename}</span>}
          </div>
        </Field>

        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">
            {editing ? 'Save changes' : sign < 0 ? 'Record expense' : 'Add funds'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
