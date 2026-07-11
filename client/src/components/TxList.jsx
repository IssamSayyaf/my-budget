import React, { useRef, useState } from 'react';
import { api } from '../api.js';
import { useFetch, Empty } from '../ui.jsx';
import { fmt } from '../format.js';
import { compressImage } from '../image.js';

/** Transaction history of one wallet, with edit/delete on every row,
 *  a running "cash left" column, and receipt view/attach.
 *  Editing or deleting an old row re-derives every balance and chart. */
export default function TxList({ wallet, version, onEdit, onChanged }) {
  const { data: txs } = useFetch(`/api/wallets/${wallet.id}/transactions`, [wallet.id, version]);
  const [attachFor, setAttachFor] = useState(null); // tx waiting for a file pick
  const fileRef = useRef(null);

  const remove = async (tx) => {
    if (window.confirm(`Delete this ${tx.amount < 0 ? 'expense' : 'funding'} of ${fmt(Math.abs(tx.amount))}?`)) {
      await api.del(`/api/transactions/${tx.id}`);
      onChanged();
    }
  };

  const pickReceipt = (tx) => {
    setAttachFor(tx);
    fileRef.current?.click();
  };

  const uploadReceipt = async (file) => {
    if (!file || !attachFor) return;
    const img = await compressImage(file);
    await api.post(`/api/transactions/${attachFor.id}/receipt`, img);
    setAttachFor(null);
    onChanged();
  };

  if (!txs) return null;
  if (txs.length === 0) return <Empty>No transactions in this wallet yet.</Empty>;

  return (
    <div className="tx-list">
      <input type="file" accept="image/*" hidden ref={fileRef}
        onChange={(e) => { uploadReceipt(e.target.files[0]); e.target.value = ''; }} />
      <div className="tx-row tx-head">
        <span className="tx-date">Date</span>
        <span className="tx-payee">Payee</span>
        <span className="tag" style={{ visibility: 'hidden' }}>src</span>
        <span className="tx-amount">Amount</span>
        <span className="tx-balance">Cash left</span>
        <span style={{ width: 78 }} />
      </div>
      {txs.map((tx) => (
        <div className="tx-row" key={tx.id}>
          <span className="tx-date">{tx.date}</span>
          <span className="tx-payee">{tx.payee || tx.note || '—'}</span>
          <span className="tag">{tx.source}</span>
          <span className="tx-amount" style={{ color: tx.amount < 0 ? 'var(--bad)' : 'var(--good)' }}>
            {tx.amount < 0 ? '−' : '+'}{fmt(Math.abs(tx.amount))}
          </span>
          <span className="tx-balance" title="Cash left in this wallet after this transaction">
            {fmt(tx.balance_after)}
          </span>
          {tx.receipt_id ? (
            <a className="icon-btn" title="View receipt" href={`/api/receipts/${tx.receipt_id}`}
              target="_blank" rel="noreferrer">🧾</a>
          ) : (
            <button className="icon-btn" title="Attach receipt photo" onClick={() => pickReceipt(tx)}>📎</button>
          )}
          <button className="icon-btn" title="Edit" onClick={() => onEdit(tx)}>✏️</button>
          <button className="icon-btn" title="Delete" onClick={() => remove(tx)}>🗑</button>
        </div>
      ))}
    </div>
  );
}
