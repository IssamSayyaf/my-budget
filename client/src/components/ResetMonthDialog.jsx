import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, useFetch, Empty } from '../ui.jsx';
import { fmtMonth } from '../format.js';

/** Reset a month back to how it started: deletes everything recorded inside
 *  that month (spending, funding, transfers, income, investment events and
 *  attached receipts). Rollover from earlier months is untouched — balances
 *  are derived, so the month simply returns to its opening state.
 *  A full database backup is written automatically before anything is
 *  deleted, so even a mistaken reset is recoverable. */
export default function ResetMonthDialog({ month: initialMonth, onClose, onDone }) {
  const [month, setMonth] = useState(initialMonth);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { data: summary } = useFetch(
    /^\d{4}-\d{2}$/.test(month) ? `/api/months/${month}/summary` : null,
    [month]
  );

  const total = summary
    ? summary.transactions + summary.transfers + summary.income + summary.invest_events
    : 0;

  const reset = async () => {
    setError(null);
    setBusy(true);
    try {
      const out = await api.post(`/api/months/${month}/reset`, {});
      window.alert(`✓ ${fmtMonth(month)} was reset.\nA backup was saved first: server/data/backups/${out.backup}`);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="⟲ Reset a month" onClose={onClose}>
      <p className="tile-sub" style={{ marginTop: 0 }}>
        Puts the month back to exactly how it began: everything recorded
        inside it is deleted, while money carried over from earlier months
        stays untouched. A full backup of the database is saved automatically
        before anything is removed.
      </p>
      <Field label="Month to reset">
        <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setConfirmed(false); }}
          style={{ width: 170 }} />
      </Field>

      {!summary ? (
        <Empty>Checking what this would delete…</Empty>
      ) : total === 0 ? (
        <Empty>Nothing is recorded in {fmtMonth(month)} — it is already at its starting state.</Empty>
      ) : (
        <div className="tile" style={{ marginBottom: 12 }}>
          <div className="tile-label">This will permanently delete from {fmtMonth(month)}</div>
          <div className="reason-list" style={{ marginTop: 6 }}>
            {summary.transactions > 0 && <div className="reason-row"><span>Wallet transactions (spending & funding)</span><b>{summary.transactions}</b></div>}
            {summary.transfers > 0 && <div className="reason-row"><span>Transfers between wallets</span><b>{summary.transfers}</b></div>}
            {summary.income > 0 && <div className="reason-row"><span>Income / pocket entries</span><b>{summary.income}</b></div>}
            {summary.invest_events > 0 && <div className="reason-row"><span>Investment events</span><b>{summary.invest_events}</b></div>}
            {summary.receipts > 0 && <div className="reason-row"><span>Attached receipt photos</span><b>{summary.receipts}</b></div>}
          </div>
        </div>
      )}

      {total > 0 && (
        <label className="row" style={{ marginBottom: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>I understand — delete these {total} entries and reset {fmtMonth(month)}</span>
        </label>
      )}

      {error && <div className="error-text">{error}</div>}
      <div className="row-end">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-danger" disabled={busy || total === 0 || !confirmed} onClick={reset}>
          ⟲ Reset {fmtMonth(month)}
        </button>
      </div>
    </Modal>
  );
}
