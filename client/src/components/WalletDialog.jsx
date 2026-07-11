import React, { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field } from '../ui.jsx';
import { PALETTE } from '../theme.js';

const ICONS = ['💰', '🏠', '🛒', '❤️', '✈️', '🎨', '📺', '📈', '🚗', '🏋️', '🎁', '📱', '🍽️', '⚕️', '📚', '🐾'];

/** Create or edit a wallet (name, icon, color, monthly allocation). */
export default function WalletDialog({ wallet, onClose, onDone }) {
  const editing = Boolean(wallet);
  const [name, setName] = useState(wallet?.name ?? '');
  const [icon, setIcon] = useState(wallet?.icon ?? '💰');
  const [color, setColor] = useState(wallet?.color ?? PALETTE[0]);
  const [alloc, setAlloc] = useState(wallet?.monthly_alloc ?? '');
  const [target, setTarget] = useState(wallet?.target_amount ?? '');
  const [targetDate, setTargetDate] = useState(wallet?.target_date?.slice(0, 7) ?? '');
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const body = {
      name: name.trim(),
      icon,
      color,
      monthly_alloc: parseFloat(alloc) || 0,
      target_amount: parseFloat(target) > 0 ? parseFloat(target) : null,
      target_date: targetDate || null,
    };
    if (!body.name) return setError('Give the wallet a name.');
    try {
      if (editing) await api.put(`/api/wallets/${wallet.id}`, body);
      else await api.post('/api/wallets', body);
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={editing ? `Edit ${wallet.name}` : 'New wallet'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name">
          <input autoFocus value={name} placeholder="e.g. Car, Gym, Emergency fund"
            onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Icon">
          <div className="row">
            <input value={icon} onChange={(e) => setIcon(e.target.value)} style={{ width: 64, textAlign: 'center' }} />
            <div className="swatches">
              {ICONS.map((i) => (
                <button key={i} type="button" className="icon-btn" style={{ fontSize: 17 }} onClick={() => setIcon(i)}>{i}</button>
              ))}
            </div>
          </div>
        </Field>
        <Field label="Color">
          <div className="row">
            <div className="swatches">
              {PALETTE.map((c) => (
                <button key={c} type="button" aria-label={c}
                  className={`swatch${color === c ? ' selected' : ''}`}
                  style={{ background: c }} onClick={() => setColor(c)} />
              ))}
            </div>
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)}
              style={{ width: 44, padding: 2 }} title="Custom color" />
          </div>
        </Field>
        <Field label="Monthly allocation (used by auto-distribute)">
          <input type="number" step="0.01" min="0" value={alloc} placeholder="0.00"
            onChange={(e) => setAlloc(e.target.value)} style={{ width: 140 }} />
        </Field>
        <Field label="Savings goal (optional) — target amount and when you need it">
          <div className="row">
            <input type="number" step="0.01" min="0" value={target} placeholder="e.g. 2000"
              onChange={(e) => setTarget(e.target.value)} style={{ width: 140 }} />
            <input type="month" value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)} className="month-picker" />
          </div>
        </Field>

        {error && <div className="error-text">{error}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{editing ? 'Save' : 'Create wallet'}</button>
        </div>
      </form>
    </Modal>
  );
}
