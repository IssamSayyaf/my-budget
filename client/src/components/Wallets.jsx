import React, { useState } from 'react';
import { api } from '../api.js';
import { useFetch, Empty, StatTile } from '../ui.jsx';
import { fmt } from '../format.js';
import AddMoneyDialog from './AddMoneyDialog.jsx';
import MoveMoneyDialog from './MoveMoneyDialog.jsx';
import WalletDialog from './WalletDialog.jsx';
import TxDialog from './TxDialog.jsx';
import TxList from './TxList.jsx';
import ReturnDialog from './ReturnDialog.jsx';
import CashDialog from './CashDialog.jsx';
import ResetMonthDialog from './ResetMonthDialog.jsx';

export default function Wallets({ month, version, refresh }) {
  const { data: wallets, error } = useFetch(`/api/wallets?month=${month}`, [month, version]);
  // Pocket as of the viewed month's end — past months are pure snapshots.
  const { data: cashData } = useFetch(`/api/cash?month=${month}`, [month, version]);
  const [dialog, setDialog] = useState(null); // {kind, ...props}
  const [openHistory, setOpenHistory] = useState(null); // wallet id with expanded tx list

  if (error) return <Empty>Could not reach the server: {error}</Empty>;
  if (!wallets) return <Empty>Loading…</Empty>;

  const close = () => setDialog(null);
  const done = () => { close(); refresh(); };

  const move = async (index, dir) => {
    // Reorder by swapping with the neighbour and sending the full new order.
    const ids = wallets.map((w) => w.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    await api.post('/api/wallets/reorder', { ids });
    refresh();
  };

  const removeWallet = async (w) => {
    const msg = `Delete "${w.name}"?\n\nThis permanently deletes the wallet AND all its transactions, which changes historical charts.`;
    if (window.confirm(msg)) {
      await api.del(`/api/wallets/${w.id}`);
      refresh();
    }
  };

  // Pocket = earned money not allocated to any wallet (as of viewed month).
  // In wallets = sum of every wallet's remaining.
  const cash = cashData?.cash ?? 0;
  const inWallets = wallets.reduce((s, w) => s + w.remaining, 0);

  return (
    <div>
      <div className="grid-tiles">
        <StatTile label="👛 Pocket" value={fmt(cash)} sub="cash not in any wallet" />
        <StatTile label="In wallets" value={fmt(inWallets)} />
        <StatTile label="Total money" value={fmt(cash + inWallets)} sub="pocket + wallets" />
      </div>
      <div className="toolbar">
        <button className="btn btn-primary" onClick={() => setDialog({ kind: 'income' })}>➕ Add money</button>
        <button className="btn" onClick={() => setDialog({ kind: 'move' })}>⇄ Move money</button>
        <button className="btn" onClick={() => setDialog({ kind: 'cash' })}>👛 Pocket</button>
        <button className="btn" onClick={() => setDialog({ kind: 'wallet' })}>🗂 New wallet</button>
        <button className="btn" style={{ marginLeft: 'auto', color: 'var(--bad)' }}
          onClick={() => setDialog({ kind: 'reset' })}>⟲ Reset month</button>
      </div>
      <p className="tile-sub" style={{ margin: '-6px 0 14px' }}>
        Unspent wallet money and your pocket roll over to the next month
        automatically. When new income arrives, add it with ➕ and
        auto-distribute it to fund the month.
      </p>

      {wallets.length === 0 && (
        <Empty>No wallets yet — create one, or run <code>npm run seed</code> in server/ for the starter set.</Empty>
      )}

      <div className="wallet-grid">
        {wallets.map((w, i) => {
          const available = w.rollover + w.funded;
          const ratio = available > 0 ? Math.min(w.spent / available, 1) : (w.spent > 0 ? 1 : 0);
          return (
            <div key={w.id} className={`card wallet-card${w.overspent ? ' overspent' : ''}`} style={{ borderTopColor: w.color }}>
              <div className="wallet-head">
                <span className="wallet-icon">{w.icon}</span>
                <span className="wallet-name">{w.name}</span>
                {w.overspent && <span className="badge">OVERSPENT</span>}
                <span className="wallet-remaining" style={{ color: w.overspent ? 'var(--bad)' : 'inherit' }}>
                  {fmt(w.remaining)}
                </span>
              </div>

              <div className="progress">
                <div
                  className="progress-fill"
                  style={{ width: `${ratio * 100}%`, background: w.overspent ? 'var(--bad)' : w.color }}
                />
              </div>

              <div className="wallet-stats">
                <span>Allocation<b>{fmt(w.monthly_alloc)}</b></span>
                <span>Funded<b>{fmt(w.funded)}</b></span>
                <span>Spent<b>{fmt(w.spent)}</b></span>
                <span>Rollover<b>{fmt(w.rollover)}</b></span>
              </div>

              {w.target_amount > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div className="tile-sub" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                    <span>🎯 {fmt(w.remaining)} of {fmt(w.target_amount)}{w.target_date ? ` by ${w.target_date.slice(0, 7)}` : ''}</span>
                    <b>{w.goalPct}%</b>
                  </div>
                  <div className="progress">
                    <div className="progress-fill" style={{ width: `${w.goalPct}%`, background: w.color }} />
                  </div>
                </div>
              )}

              <div className="wallet-actions">
                <button className="btn btn-sm" onClick={() => setDialog({ kind: 'tx', wallet: w, mode: 'spend' })}>− Spend</button>
                <button className="btn btn-sm" onClick={() => setDialog({ kind: 'tx', wallet: w, mode: 'fund' })}>+ Fund</button>
                <button className="btn btn-sm" onClick={() => setDialog({ kind: 'return', wallet: w })}>↩ To pocket</button>
                <button className="btn btn-sm" onClick={() => setOpenHistory(openHistory === w.id ? null : w.id)}>
                  {openHistory === w.id ? 'Hide' : 'History'}
                </button>
                <button className="icon-btn" title="Edit wallet" onClick={() => setDialog({ kind: 'wallet', wallet: w })}>✏️</button>
                <button className="icon-btn" title="Move up" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button className="icon-btn" title="Move down" onClick={() => move(i, 1)} disabled={i === wallets.length - 1}>↓</button>
                <button className="icon-btn" title="Delete wallet" onClick={() => removeWallet(w)}>🗑</button>
              </div>

              {openHistory === w.id && (
                <TxList
                  wallet={w}
                  version={version}
                  onEdit={(tx) => setDialog({ kind: 'tx', wallet: w, mode: 'edit', tx })}
                  onChanged={refresh}
                />
              )}
            </div>
          );
        })}
      </div>

      {dialog?.kind === 'income' && <AddMoneyDialog wallets={wallets} onClose={close} onDone={done} />}
      {dialog?.kind === 'move' && <MoveMoneyDialog wallets={wallets} onClose={close} onDone={done} />}
      {dialog?.kind === 'wallet' && <WalletDialog wallet={dialog.wallet} onClose={close} onDone={done} />}
      {dialog?.kind === 'return' && (
        <ReturnDialog wallet={dialog.wallet} onClose={close} onDone={done} />
      )}
      {dialog?.kind === 'cash' && (
        <CashDialog month={month} cash={cash} onClose={close} onDone={() => refresh()} />
      )}
      {dialog?.kind === 'reset' && (
        <ResetMonthDialog month={month} onClose={close} onDone={done} />
      )}
      {dialog?.kind === 'tx' && (
        <TxDialog wallet={dialog.wallet} mode={dialog.mode} tx={dialog.tx} onClose={close} onDone={done} />
      )}
    </div>
  );
}
