import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, useFetch } from '../ui.jsx';

const KINDS = ['ETF', 'Stock', 'Crypto', 'Fund', 'Cash', 'Other'];

/** Create or edit a holding; optionally link it to a wallet (e.g. Investing). */
export default function HoldingDialog({ holding, onClose, onDone }) {
  const editing = Boolean(holding);
  const { data: wallets } = useFetch('/api/wallets', []);
  const [name, setName] = useState(holding?.name ?? '');
  const [kind, setKind] = useState(holding?.kind ?? 'ETF');
  const [walletId, setWalletId] = useState(holding?.wallet_id ?? '');
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Give the holding a name.');
    const body = { name: name.trim(), kind, wallet_id: walletId ? Number(walletId) : null };
    try {
      if (editing) await api.put(`/api/holdings/${holding.id}`, body);
      else await api.post('/api/holdings', body);
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={editing ? `Edit ${holding.name}` : 'New holding'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name">
          <input autoFocus value={name} placeholder="e.g. MSCI World ETF"
            onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Kind">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="Linked wallet (optional)">
          <select value={walletId ?? ''} onChange={(e) => setWalletId(e.target.value)}>
            <option value="">— none —</option>
            {(wallets ?? []).map((w) => <option key={w.id} value={w.id}>{w.icon} {w.name}</option>)}
          </select>
        </Field>

        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{editing ? 'Save' : 'Create holding'}</button>
        </div>
      </form>
    </Modal>
  );
}
